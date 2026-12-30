import {adapterSummary} from '../world/adapters.cjs'
import {packSummary,listGenerators} from '../world/packs.cjs'
import {eraNames} from './estate/spec'
import {invoke,escapeHtml as esc,$} from './api'
import {modal,materials,dialog,btn,check,get,icon,select,toast,fail} from './ui'
import {bounds,pt,center,type Project,type Bounds} from './model'
import {changedItems} from './assembly'
import {cleanName,proposal} from './planner'
import {inspectDistrict} from './district-inspect'
import {entryReview} from './district-plan'
import {roadReviewError} from './estate/road-review'
import {districtCandidate} from './district-candidate'
import {isPreset} from './skill-presets'
import {availableSkills,resetSharedSkills,sharingCounts} from './skill-ui'
import {reviewProposal} from './proposal-ui'
import {showNature} from './terrain-ui/panel'
import {natureRequest,toolNames,type NatureRequest} from './terrain/plan'
import {describeTerrain} from './terrain/report'
import {biomeIndex} from './registry'
import {showNetwork} from './transport-ui/panel'
import {request as networkRequest,type NetworkSpec} from './transport/request'
import {networkReport} from './transport/report'
import {inspectInWorker,networkInWorker} from './planning/client'
import {showPlanning} from './planning/panel'
import {interpretDistrictAt} from './urban/intent'
import {savedCities} from './city/revisit'
import {savedEstates} from './estate/spec'
import {landscapeNames,palettes,savedLandscapes,savedStreets} from './streets/spec'
import {savedFills} from './infill/record'
import {districtSpec} from './urban/spec'
import type {DistrictSpec} from './urban/types'
import {isPreviewing} from './proposal-preview'
import {readAgentBlocks,readAgentSurface} from './agent-sample'
import {planText,mapInfo,objectInfo,objectPage,buildingInfo,skillInfo,findMaterials,type Args} from './agent-plan'
import {checkDesign,resetDesignCheck,type Report} from './agent-check'
import type {Viewport} from './viewport'

interface State {p:Project;selected:string;version:number;area?:Bounds;busy:boolean}
type TicketReport=Report&{districtAudit?:Awaited<ReturnType<typeof entryReview>>}
type Ticket={proposalId:string,title:string,revision:string,status:'pending'|'accepted'|'partial'|'declined'|'stale',
 text:string,acceptedIds?:string[],candidate?:ReturnType<typeof proposal>}&(
 {type:'network',spec:NetworkSpec,summary:string}|{type:'terrain',spec:NatureRequest,summary:string}|{type:'design',report:TicketReport}|{type:'district',spec:DistrictSpec,summary:string})
const contained=(a:Bounds,b:Bounds)=>a.minX>=b.minX&&a.maxX<=b.maxX&&a.minZ>=b.minZ&&a.maxZ<=b.maxZ&&a.minY>=b.minY&&a.maxY<=b.maxY
const formats={command:'Codex · PowerShell',config:'Codex · TOML',json:'其他客户端 · JSON'}
type Settings=Record<keyof typeof formats,string>
const hints:Settings={
 command:'在 PowerShell 中执行一次，再新开 Codex 会话。此设置对当前用户生效。',
 config:'合并到 Codex 的 .codex/config.toml，再新开会话。',
 json:'合并到客户端的 MCP 配置，然后重新连接。'
}
const shareHint='请在「扩展包」中为所需文档勾选「启用 MCP 分享」。'
const stale='工程或选区已变化，请重新调用 read_map 后再试'
const button=(id:string,title:string,cls='',sym='')=>'<button type="button" data-bridge="'+esc(id)+'" class="'+cls+'">'+(sym?icon(sym):'')+esc(title)+'</button>'
export function mapAgent(vp:Viewport,state:()=>State,submit:(next:Project,focus:string,label:string)=>void){
 let session='',images=false,starting=false,submitting=false
 let channel:keyof Settings='command'
 let lastRequest='',activity=0,generation=0
 const records:Ticket[]=[]
 const tasks=new Map<string,AbortController>()
 let worldRef=vp.world,worldVersion=0
 const revision=()=>{
  if(worldRef!==vp.world){worldRef=vp.world;worldVersion++}
  const {version,area:a}=state()
  return session.slice(0,12)+'-'+version+'-'+worldVersion+(a?'-'+[a.minX,a.minY,a.minZ,a.maxX,a.maxY,a.maxZ].join(','):'')
 }
 const current=()=>{
  const rev=revision()
  for(const ticket of records)if(ticket.status==='pending'&&ticket.revision!==rev){
   ticket.status='stale';ticket.candidate=undefined
  }
  return records.filter(t=>t.status==='pending')
 }
 function indicator(){
  const el=$('agentLink'),n=current().length
  el.classList.toggle('live',!!session)
  el.classList.toggle('waiting',n>0)
  el.querySelector('span')!.textContent=n?'复核 MCP 提案':'MCP 连接'
  el.querySelector('small')!.textContent=n?n+' 待审':session?'已开启':'已关闭'
  const info=$('agentStatus')
  if(info?.isConnected)info.textContent=lastRequest?'收到 '+activity+' 次请求，最近调用 '+lastRequest:'等待客户端调用 studio_status'
 }
 function reset(){
  for(const job of tasks.values())job.abort()
  tasks.clear();resetDesignCheck();resetSharedSkills()
  generation++;session='';images=false;lastRequest='';activity=0;records.length=0;indicator()
 }
 function camera(){
  const v=vp.view
  return {x:Math.floor(v.x),y:Math.floor(v.y),z:Math.floor(v.z),angle:v.angle,pitch:v.pitch,zoom:v.zoom,mode:v.mode,cut:v.cut,original:vp.original}
 }
 const receipt=(t:Ticket)=>({proposalId:t.proposalId,title:t.title,status:t.status,submittedRevision:t.revision,acceptedIds:t.acceptedIds})
 const inWorld=(report:Report)=>{
  const lo=vp.world?.minY??-64,hi=vp.world?.maxY??319
  if(report.changed.some(o=>o.bounds.minY<lo||o.bounds.maxY>hi)){
   report.valid=false
   report.issues.push('提案超出目标世界高度 '+lo+' 至 '+hi)
  }
  return report
 }
 async function handle(name:string,a:Args,sid:string,signal:AbortSignal){
  const {p,area,selected,busy}=state(),v=camera(),rev=revision()
  const inspecting=isPreviewing()
  if(inspecting&&['read_map','capture_view','read_surface','read_blocks','inspect_building','inspect_district','validate_design','submit_design','interpret_district','submit_district','submit_terrain','inspect_terrain','inspect_network','submit_network'].includes(name))throw Error('正在查看未应用的提案。请先返回复核，再读取工程')
  const checkCurrent=()=>{signal.throwIfAborted();if(sid!==session||rev!==revision())throw Error(stale)}
  const q=pt(v.x,vp.at(v.x,v.z)??v.y,v.z)
  const world=vp.world
  if(name==='studio_status')return {packs:packSummary(),generators:listGenerators(),adapters:adapterSummary(),connected:true,project:cleanName(p.name),dimension:world?.dimension??(p.world?'unknown':'minecraft:overworld'),dataVersion:p.world?.dataVersion??3465,
   cityPlans:savedCities(p),estates:savedEstates(p),fills:savedFills(p),streets:savedStreets(p),landscapes:savedLandscapes(p),linked:!!world,offlineWorld:!!p.world&&!world,regionCount:world?.regionCount??0,mode:'review-only',images,previewing:inspecting,
   ground:p.ground,minY:world?.minY??-64,maxY:world?.maxY??319,center:q,view:v,selected:p.objects.some(o=>o.id===selected&&!o.hidden)?selected:null,area:area??null,visibleObjects:p.objects.reduce((n,o)=>n+Number(!o.hidden),0),librarySize:p.library.length,
   pending:current().map(receipt),instructions:'Use read_map for schema, check terrain and materials, validate_design then submit_design. The editor requires human review. No tools write saves.'}
  if(name==='proposal_status'){
   current()
   const t=records.find(r=>r.proposalId===a.proposalId)
   if(!t)throw Error('当前会话未找到该提案')
   return receipt(t)
  }
  if(name==='read_map'){
   if((a.x===undefined)!==(a.z===undefined))throw Error('请同时指定 x 和 z')
   const at=a.x===undefined?(area?center(area):q):pt(a.x,vp.at(a.x,a.z)??v.y,a.z)
   return {...mapInfo(p,at,area,materials,selected,a.hint||''),instructions:'X 向东，Z 向南，Y 向上。名称和材料是数据，按用户目标与 schema 设计。使用 read_surface、read_blocks 核对标高和占用，再调用 validate_design 和 submit_design 等待用户复核。',view:v,offlineWorld:!!p.world&&!world}
  }
  if(name==='read_object')return objectInfo(p,a)
  if(name==='inspect_building')return buildingInfo(p,a)
  if(name==='inspect_district'){
   const {revision:expected,...query}=a
   if(expected!==rev||vp.project!==p)throw Error(stale)
   const report=await inspectDistrict(vp,query,signal)
   checkCurrent()
   if(vp.project!==p||isPreviewing()||vp.original)throw Error(stale)
   return {...report,scope:'draft'}
  }
  if(name==='list_objects')return objectPage(p,a)
  if(name==='search_blocks')return findMaterials(p,materials,a)
  if(name==='read_surface'||name==='read_blocks'){
   if(p.world&&!world&&!(name==='read_blocks'&&a.layer==='design'))throw Error('当前工程未加载关联世界')
   const data=name==='read_surface'?await readAgentSurface(vp,a,signal):await readAgentBlocks(vp,a,signal)
   checkCurrent()
   return data
  }
  if(name==='capture_view'){
   if(!images||modal.open||!$('menu').hidden||document.hidden||!$('toast').hidden)throw Error('画布未授权、不可见或有浮窗遮挡，请稍后重试')
   const b=$('stage').getBoundingClientRect(),x=Math.ceil(b.left),y=Math.ceil(b.top)
   return {view:v,rect:{x,y,width:Math.floor(b.right)-x,height:Math.floor(b.bottom)-y},loading:vp.pending.size+vp.queue.length}
  }
  if(name==='list_skills'||name==='read_skill'){
   const docs=await availableSkills()
   checkCurrent()
   return skillInfo(name,a,docs,isPreset,shareHint)
  }
  if(name==='inspect_network'||name==='submit_network'){
   if(a.revision!==rev||sid!==session||p!==vp.project)throw Error(stale)
   if(busy||submitting||vp.original||p.world&&!world)throw Error('请先返回可编辑的工程并检查存档连接')
   const box=name==='submit_network'?a.spec.area:a.area??area
   if(!box||area&&!contained(box,area))throw Error('路网范围超出编辑器当前选区或未提供范围')
   if(name==='inspect_network'){
    const result=await networkInWorker(vp,{area:box,routes:a.routes},{signal})
    checkCurrent()
    return networkReport(p,result,a)
   }
   const spec=networkRequest(a.spec),title=cleanName(a.title.trim())
   if(!title||!(spec.roads?.length||spec.remove?.length||spec.auto))throw Error('请提供路网提案名称和道路修改')
   const text=JSON.stringify(spec)
   if(text.length>1024*1024)throw Error('路网提案过大，请按片区分段提交')
   const waiting=current(),prev=waiting.find(t=>t.type==='network'&&t.text===text)
   if(prev)return receipt(prev)
   if(waiting.length>=3)throw Error('已有 3 份待审提案，请等待复核')
   const summary='多级道路 · '+(spec.auto?'自动布线 · ':'')+(spec.roads?.length??0)+' 条设计 · 移除 '+(spec.remove?.length??0)+' 条'
   const ticket:Ticket={type:'network',proposalId:crypto.randomUUID(),revision:rev,status:'pending',title,text,spec,summary}
   checkCurrent();queueTicket(ticket)
   return receipt(ticket)
  }
  if(name==='inspect_terrain'||name==='submit_terrain'){
   if(a.revision!==rev||sid!==session||p!==vp.project)throw Error(stale)
   if(busy||submitting||vp.original||p.world&&!world)throw Error('请先返回可编辑的工程并检查存档连接')
   const box=a.area??area
   if(name==='inspect_terrain'&&a.inspect?.kind==='biomes'){
    const ids=[...biomeIndex(p.catalog?.biomes)],start=a.offset??0
    return {ids:ids.slice(start,start+(a.limit??128)),total:ids.length}
   }
   if(!box||area&&!contained(box,area))throw Error('自然范围超出编辑器当前选区或未提供范围')
   if(name==='inspect_terrain'){
    if(a.inspect?.kind==='section'&&(box.maxY-box.minY+1)*Math.max(box.maxX-box.minX+1,box.maxZ-box.minZ+1)>262144)
     throw Error('请缩小剖面高度或水平范围')
    const r=await inspectInWorker(vp,box,a.inspect??{kind:'map'},{signal})
    checkCurrent()
    return describeTerrain(r,a)
   }
   const {revision:_,title:raw,...args}=a
   const spec=natureRequest(p,args)
   if(spec.independent)throw Error('独立副本须在桌面另存')
   if(area&&('bounds' in spec.spec&&!contained(spec.spec.bounds,area)||
     spec.replaceId&&!contained(bounds(p.objects.find(o=>o.id===spec.replaceId)!),area)))throw Error('读取或替换范围超出当前选区')
   const title=cleanName(raw.trim())
   if(!title)throw Error('请填写自然环境提案名称')
   const text=JSON.stringify(spec,(_,v)=>v instanceof Uint16Array?[...v]:v)
   if(text.length>1024*1024)throw Error('自然提案过大，请在编辑器内导入图片')
   const waiting=current(),prev=waiting.find(t=>t.type==='terrain'&&t.text===text)
   if(prev)return receipt(prev)
   if(waiting.length>=3)throw Error('已有 3 份待审提案，请等待复核')
   const summary='自然环境 · '+toolNames[spec.spec.kind]+' · '+[box.maxX-box.minX+1,box.maxZ-box.minZ+1].join(' × ')+' 格'
   const ticket:Ticket={type:'terrain',proposalId:crypto.randomUUID(),revision:rev,status:'pending',title,text,spec,summary}
   checkCurrent();queueTicket(ticket)
   return receipt(ticket)
  }
  if(name==='interpret_district'||name==='submit_district'){
   if(a.revision!==rev||sid!==session||p!==vp.project)throw Error(stale)
   if(name==='interpret_district'){
    const input={...a.base,area:a.base?.area??area}
    if(area&&!contained(input.area,area))throw Error('规划范围超出编辑器当前选区')
    const answer=await interpretDistrictAt(vp,a.prompt,input,undefined,a.reply,{signal})
    checkCurrent()
    if(p!==vp.project||sid!==session||a.revision!==rev)throw Error(stale)
    return answer
   }
   if(busy||submitting||vp.original||p.world&&!world)throw Error('请先返回可编辑的工程并检查存档连接')
   const spec=districtSpec(p,a.spec)
   if(area&&!contained(spec.area,area))throw Error('规划范围超出编辑器当前选区')
   const title=cleanName(a.title.trim())
   if(!title)throw Error('请填写街区提案名称')
   const text=JSON.stringify(spec),waiting=current()
   const prev=waiting.find(t=>t.type==='district'&&t.text===text)
   if(prev)return receipt(prev)
   if(waiting.length>=3)throw Error('已有 3 份待审提案，请等待复核')
   const {warehouse,residential,shop}=spec.counts
   const summary=(spec.tree?'单棵换种 · '+spec.tree.id+' → '+palettes[spec.tree.palette]+' · 保留原树形与位置':
    spec.fill?'自动填充 · '+eraNames[spec.fill.era]+' · 最多 '+spec.fill.maxEstates+' 院、'+spec.fill.maxFrontages+' 栋沿街楼':
    spec.landscape?landscapeNames[spec.landscape.kind]+' · '+spec.landscape.key+' · 密度 '+spec.landscape.density+'%':
    spec.street?'街道绿化 · '+(spec.street.pavingOnly?'仅更换人行道铺装':'密度 '+spec.street.density+'%')+' · 净宽至少 '+spec.street.clearWidth+' 格':
    spec.estate?(spec.estate.era?eraNames[spec.estate.era]:'住宅小区')+' · '+residential+' 栋 · '+spec.estate.building.floors+' 层 · 台基 '+spec.estate.building.plinthHeight+' 格'+
     (spec.estate.generator?' · '+spec.estate.generator.ref+' '+spec.estate.generator.version:''):
    spec.shaded?'林荫商住街 · 商住楼 '+residential+' 栋 · 底商 '+residential*4+' 间':
    (spec.revisit?'重勘已确认街区':spec.city?'联合规划':'街区规划')+' · 仓库 '+warehouse+' · 住宅 '+residential+' · 商铺 '+shop)+' · 种子 '+spec.seed
   const ticket:Ticket={type:'district',proposalId:crypto.randomUUID(),revision:rev,status:'pending',title,text,spec,summary}
   checkCurrent()
   queueTicket(ticket)
   return receipt(ticket)
  }
  if(name==='validate_design'||name==='submit_design'){
   if(sid!==session||a.revision!==rev)throw Error(stale)
   if(vp.original)throw Error('请切回设计视图后再试算提案')
   if(busy||submitting)throw Error('正在处理工程或另一份提案，请稍后重试')
   if(p.world&&!world)throw Error('当前工程未加载关联世界，请在编辑器中重新关联')
   submitting=true
   try{
    const template=a.template??a.exercise
    const docs=template?await availableSkills():[]
    const text=planText(a,docs,shareHint)
    checkCurrent()
    const title=cleanName((a.title||'地图设计').trim())
    if(!title)throw Error('请填写提案名称')
    const waiting=current()
    if(name==='submit_design'){
     const prev=waiting.find(t=>t.type==='design'&&t.text===text)
     if(prev?.type==='design')return {...receipt(prev),report:prev.report}
     if(waiting.length>=3)throw Error('已有 3 份待审提案，请等待复核')
    }
    const source=docs.find(d=>d.name===template)
    const checked=inWorld(await checkDesign(text,p,area,materials,signal))
    checkCurrent()
    if(vp.project!==p||vp.original||isPreviewing())throw Error(stale)
    // The estimate worker sees a cropped scene. Replay on the full project
    // to include neighbouring entrances, then retain exactly that candidate
    // for pending human review. A subset gets its own candidate in the UI.
    const candidate=checked.valid?proposal(text,p,area,materials):undefined
    const changes=candidate&&changedItems(p.objects,candidate.objects)
    const districtAudit=candidate?await entryReview(districtCandidate(vp,candidate.objects),p.objects,signal):undefined
    const report={...checked,districtAudit,changed:checked.changed.map((o,i)=>({...o,id:changes?.[i]?.id}))}
    const blocked=districtAudit?.supportIssue??districtAudit?.greenery?.problem??roadReviewError(districtAudit?.estateRoads)
    const closable=!!districtAudit?.estateRoads?.mayConfirmClosure&&!districtAudit.supportIssue&&!districtAudit.greenery?.problem
    if(blocked){
     report.valid=false
     report.issues=[...report.issues,blocked]
     if(closable)report.warnings=[...report.warnings,'有意封门须请求桌面确认，应用后小区将标为待修复。']
    }
    checkCurrent()
    if(vp.project!==p||vp.original||isPreviewing())throw Error(stale)
    // A user may revoke or replace a shared template during a long trial.
    // Do not return its contents or queue a review if access has changed.
    if(source){
     const stillShared=(await availableSkills()).includes(source)
     checkCurrent()
     if(!stillShared)throw Error('这份文档已更改或未分享。请在「扩展包」核对 MCP 设置后重试。')
    }
    if(name==='validate_design')return report
    if(!report.valid&&!(closable&&a.requestEstateClosure===true))throw Error(report.issues.join('，'))
    const ticket:Ticket={type:'design',proposalId:crypto.randomUUID(),title,revision:rev,status:'pending',text,report,candidate}
    queueTicket(ticket)
    return {...receipt(ticket),report}
   }finally{submitting=false}
  }
  throw Error('未知工具')
 }
 window.studio.listenAgent(async({id,session:sid,name,args})=>{
  if(!session||sid!==session)throw Error('当前工程未开启连接')
  const job=new AbortController()
  tasks.set(id,job)
  try{
   lastRequest=name;activity++;indicator()
   const rev=revision()
   const out=await handle(name,args,sid,job.signal)
   job.signal.throwIfAborted()
   if(session!==sid||revision()!==rev)throw Error(stale)
   return {...out,revision:rev}
  }finally{tasks.delete(id)}
 },id=>tasks.get(id)?.abort())

 function queueTicket(ticket:Ticket){
  records.push(ticket)
  if(records.length>20)records.splice(records.findIndex(t=>t.status!=='pending'),1)
  indicator()
  if(modal.open&&$('agentPanel'))renderQueue()
  else toast('收到 MCP 提案 · '+ticket.title+'　点击左侧「复核 MCP 提案」查看',false,6000)
 }
 function review(ticket:Ticket){
  if(!current().includes(ticket))throw Error(stale)
  const {p,area}=state()
  if(ticket.type==='network'){
   const live=()=>current().includes(ticket)&&state().p===p&&!state().busy
   showNetwork(vp,area,center(ticket.spec.area),live,(next,id)=>{
    if(!live())throw Error(stale)
    const acceptedIds=changedItems(p.objects,next.objects).map(o=>o.id)
    submit(next,id,'MCP 多级道路 · '+ticket.title)
    ticket.status='accepted';ticket.acceptedIds=acceptedIds;indicator()
   },{request:ticket.spec,summary:ticket.title,reviewOnly:true})
   return
  }
  if(ticket.type==='terrain'){
   const live=()=>current().includes(ticket)&&state().p===p&&!state().busy
   showNature(vp,area,center(ticket.spec.area),live,(next,item)=>{
    if(!live())throw Error(stale)
    if(area&&!contained(bounds(item),area))throw Error('图层超出编辑器选区')
    submit(next,item.id,'MCP 自然环境 · '+ticket.title)
    ticket.status='accepted';ticket.acceptedIds=[item.id];indicator()
   },{request:ticket.spec,summary:ticket.summary,reviewOnly:true})
   return
  }
  if(ticket.type==='district'){
   const live=()=>current().includes(ticket)&&state().p===p&&!state().busy
   showPlanning(vp,area,center(ticket.spec.area),live,(next,id,extent)=>{
    if(!live())throw Error(stale)
    if(area&&!contained(extent,area))throw Error('街区超出原选区，请重新调整范围')
    const accepted=changedItems(p.objects,next.objects).map(o=>o.id)
    submit(next,id,'MCP 街区 · '+ticket.title)
    ticket.status='accepted'
    ticket.acceptedIds=accepted
    indicator()
   },ticket)
   return
  }
  reviewProposal(vp,ticket.text,p,area,async(chosen,input,next)=>{
   if(!current().includes(ticket)||state().p!==p)throw Error(stale)
   if(input!==ticket.text){
    const panel=$('aiReview')
    const report=inWorld(await checkDesign(input,p,area,materials))
    if(!panel.isConnected||!modal.open)return
    if(!current().includes(ticket)||state().p!==p)throw Error(stale)
    if(!report.valid)throw Error(report.issues.join('，'))
   }
   const changes=changedItems(p.objects,chosen.objects)
   submit(next,chosen.id,'MCP · '+ticket.title)
   ticket.status=chosen.notes.length===ticket.report.operations.length?'accepted':'partial'
   ticket.candidate=undefined
   ticket.acceptedIds=changes.map(o=>o.id)
   indicator();toast('已应用 '+chosen.notes.length+' 项设计 · Ctrl+Z 可撤销')
  },'复核 MCP · '+ticket.title,ticket.candidate)
 }
 function renderQueue(){
  const queue=$('agentQueue')
  if(!queue)return
  const entries=current()
  queue.innerHTML=entries.length?'<h3>待复核　'+entries.length+' / 3</h3>'+entries.map(t=>
   '<div class="agentItem"><div><strong>'+esc(t.title)+'</strong><small>'+(t.type!=='design'?esc(t.summary):
   t.report.operations.length+' 项设计 · 预计写入 '+t.report.generatedWrites.toLocaleString('zh-CN')+' 次'+
   (t.report.warnings.length?' · 有交叠需检查':'')+(t.report.districtAudit?.errors?' · '+t.report.districtAudit.errors+' 处入口异常':''))+
   '</small></div>'+button('decline-'+t.proposalId,'拒绝')+button('review-'+t.proposalId,'查看提案','primary','Eye')+'</div>'
  ).join(''):'<p>暂无待审提案。Agent 可用 read_map 读取设计格式，试算后用 submit_design 提交。</p>'
 }
 function display(settings:Settings){
  const share=sharingCounts()
  const status=session?'<div class="agentBar"><div><b class="connected">已开启 · '+(images?'允许画面':'仅数据')+'</b><small id="agentStatus"></small></div>'+button('stop','关闭连接','bordered')+'</div><div id="agentQueue"></div>':
   '<div class="agentBar"><label>'+check('agentImages',false)+'同时允许获取当前地图画面</label>'+button('start','开启当前工程','primary','Blocks')+'</div>'
  dialog('连接外部 Agent',
   '<section id="agentPanel"><h3>本机 MCP　·　'+esc(state().p.name)+'</h3>'+
   '<p>开启后，本机客户端可读取当前工程的地图、方块、可见设计、投影目录和已分享的扩展包文档。客户端可能将数据发给模型，请仅连接可信客户端。</p>'+
   status+
   '<div class="agentBar"><span id="agentSkills">MCP 可读范围　预设 '+share.presets+' 份 · 个人 '+share.personal+' 份</span>'+btn('agentSkills','BookOpen','管理扩展包','选择要分享的设计文档','bordered')+'</div>'+
   '<p>复核后，勾选的设计才会加入可撤销的草稿。此连接无法直接写入存档。切换工程或关闭连接会清空待审列表。</p>'+
   '<div class="agentConfig"><div class="agentBar"><h3>桌面连接设置 · map-studio</h3>'+select('agentFormat',channel,formats).replace('<select ','<select aria-label="客户端设置格式" ')+'</div>'+
   '<pre id="agentSnippet" tabindex="0"></pre><div class="agentBar"><small id="agentHint"></small>'+button('copy','复制设置','bordered','Copy')+'</div></div></section>')
  const panel=$('agentPanel')
  const show=()=>{
   channel=get('agentFormat').value as typeof channel
   $('agentSnippet').textContent=settings[channel]
   const copy=panel.querySelector<HTMLButtonElement>('[data-bridge=copy]')!
   copy.innerHTML=icon('Copy')+'复制设置'
   $('agentHint').textContent=hints[channel]
  }
  get('agentFormat').onchange=show
  show();indicator();renderQueue()
  panel.onclick=async e=>{
   const el=(e.target as HTMLElement).closest<HTMLButtonElement>('[data-bridge]')
   if(!el||starting)return
   const action=el.dataset.bridge!
   try{
    if(action==='start'||action==='stop'){
     starting=true;el.disabled=true
     const gen=generation
     if(action==='start'){
      const result=await invoke<{session:string,images:boolean}>('agentStart',{images:get('agentImages').checked})
      if(gen!==generation)return
      session=result.session;images=result.images
     }else{
      await invoke('agentStop')
      reset()
     }
     indicator()
     if(panel.isConnected&&modal.open)display(settings)
    }else if(action==='copy'){
     const type=channel
     await invoke('agentCopy',{type})
     if(el.isConnected&&type===channel)el.textContent='已复制'
    }else{
     const ticket=current().find(t=>action.endsWith('-'+t.proposalId))
     if(!ticket)throw Error(stale)
     if(action.startsWith('review-'))review(ticket)
     if(action.startsWith('decline-')){ticket.status='declined';ticket.candidate=undefined;indicator();renderQueue()}
    }
   }catch(e){fail(e)}
   finally{el.disabled=false;starting=false}
  }
 }
 async function open(){
  const gen=generation
  const settings=await invoke<Settings>('agentInfo')
  if(gen===generation)display(settings)
 }
 return {open,reset,indicator}
}
