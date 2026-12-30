import {$,escapeHtml as esc} from '../api'
import {bounds,center,lengthOf,type Point} from '../model'
import {icon} from '../ui'
import {landscapeNames} from '../streets/spec'
import type {DistrictCandidate,DistrictLot,Street} from '../urban/types'
import {defaultLayers,fillNames,frontage,lotLabel,uses,xyz,type Stage,stages,titles,lastStage} from './diagram'
import {eraNames} from '../estate/spec'
import type {planningMap} from './map'

const classic:Stage[]=['roads','lots','buildings']
const labels:Record<Stage,string[]>={
 roads:['已有','保护区','主路','支路'],lots:['已有','保护区','地块','留空'],buildings:['仓库','住宅','商铺','入口'],
 site:['已有','保护区'],land:['已有','保护区','丘陵'],banks:['已有','保护区','岸线'],finish:['仓库','住宅','商铺','入口']
}
function nav(steps:Stage[]){
 return steps.map((s,i)=>'<button type="button" data-stage="'+s+'" '+(i?'disabled':'class="on"')+'>'+(i+1)+'　'+titles[s]+'</button>').join('')
}
type Layer=keyof typeof defaultLayers
const layerLabels:Record<Layer,[string,string]>={
 boundary:['院界','院界内的深绿色底色'],walls:['院墙','院墙或绿篱的实际底部轮廓'],
 walks:['步道','院内铺装和院门接驳'],gates:['院门','院门内侧的通行状态标记'],
 setbacks:['楼间退让','楼栋主体各外扩最小净距的一半，检查间距'],
 projections:['建筑外挑','标出主体之外的平台与各级直梯轮廓'],
 widths:['步行净宽','按道路方向标注两侧复核得到的最窄连续宽度'],
 steps:['平台与台阶','住宅入口平台及每级台阶'],landings:['梯脚预留','蓝色虚线标出平台或直梯末端的落脚范围'],
 routes:['离院路线','仅显示复核通过且路径完整的路线'],conflicts:['冲突点','前 32 处带坐标的错误，隐藏标记不影响复核'],
 canopies:['树冠示意','按乔木包围范围绘制，隐藏后保留中心点'],shrubs:['灌木','灌木的位置'],
 facilities:['设施','座椅、花箱、灯、垃圾桶及沿街和滨水设施的位置']
}
function layerChecks(keys:Layer[]){
 return keys.map(k=>{
  const [name,title]=layerLabels[k]
  return '<label title="'+title+'"><input type="checkbox" data-plan-layer="'+k+'" '+(defaultLayers[k]?'checked':'')+'>'+name+'</label>'
 }).join('')
}
export const stepControls=`
 <div class="planToolbar">
  <div id="planStages">${nav(classic)}</div>
  <div class="planKey" id="planKey"></div>
  <button type="button" id="planLayerToggle" aria-controls="planLayers" aria-expanded="false" hidden>
   ${icon('Layers2')}图层${icon('ChevronDown')}</button>
 </div>
 <div id="planLayers" hidden role="group" aria-label="俯视图显示图层">
  <div id="estateLayers">${layerChecks(['boundary','walls','walks','gates','setbacks','projections','steps','landings','routes','conflicts'])}</div>
  <div id="greenLayers">${layerChecks(['canopies','shrubs','facilities','widths'])}</div>
 </div>`
export const reviewDetails=`
 <div id="planDetails" hidden>
  <select id="planTarget" aria-label="查看道路或地块"></select>
  <button type="button" id="locatePlanTarget" class="tiny" title="定位所选项">${icon('LocateFixed')}</button>
  <div id="planDescription"></div>
  <button type="button" id="lockLot" class="bordered" hidden></button>
  <button type="button" id="excludeLot" class="bordered" hidden></button>
 </div>
 <div class="planSummary">
  <b id="planningStatus" role="status">设置范围和接点后试算</b>
  <span id="planCounts">拖动平移 · 滚轮缩放</span>
  <button type="button" id="togglePlanIssues" aria-controls="planIssues" hidden></button>
  <progress id="planProgress" hidden></progress>
 </div>
 <div id="planIssues"></div>`
export const nextControls=`
 <button type="button" id="planBack" hidden>${icon('ChevronRight')}上一步</button>
 <button type="button" id="planNext" class="primary" hidden></button>
 <button type="button" id="confirmPlan" class="primary" hidden>确认加入工程</button>`
const percent=(grade:number)=>Math.round(grade*10)/10+'%'
const grade=(s:Street)=>s.road.network?s.road.network.grade+' · '+lengthOf(s.road)+' 格长 · '+s.road.network.crossings.length+' 处过街 · '+s.road.network.spans.length+' 段特殊结构':s.road.width+' 格宽 · '+lengthOf(s.road)+' 格长 · 最大纵坡 '+percent(s.grade)
const direction=(l:DistrictLot)=>'朝'+frontage[l.front]+' · '+l.width+' × '+l.depth+' · Y '+l.y+' · 入口 '+xyz(l.entry)
const actual=(c:DistrictCandidate)=>c.spec.shaded?'商住楼 '+c.placed.residential+'/'+c.spec.counts.residential+' 栋　底商 '+c.placed.residential*4+' 间':Object.entries(uses).map(([id,name])=>{
 const use=id as keyof typeof uses
 return name+' '+c.placed[use]+'/'+c.spec.counts[use]
}).join('　')
const inspected=(c:DistrictCandidate)=>c.access.passed+'/'+c.access.checked+' 处入口可达'
function description(c:DistrictCandidate,l:DistrictLot){
 const item=c.items.find(o=>o.id===c.ids[l.buildingId??''])
 if(!item||item.kind!=='building')return l.reason??(l.status==='excluded'?'已排除，未放置建筑':'留空')
 const entry=c.access.buildings.find(b=>b.id===item.id)
 const path=entry?.status==='pass'?'入口可达'+(entry.distance!==null?' · '+entry.distance+' 步':''):'入口待复核'
 return (c.spec.shaded?'商住楼 · 4 间底商':uses[item.style])+' · '+item.width+' × '+item.depth+' · '+item.floors+' 层 · '+path
}
interface ReviewControls {
 exclude(id:string):void
 lock(id:string):void
 locked(id:string):boolean
 canAccept():boolean
}
export function planningReview(map:ReturnType<typeof planningMap>,controls:ReviewControls){
 const next=$<HTMLButtonElement>('planNext'),back=$<HTMLButtonElement>('planBack'),accept=$<HTMLButtonElement>('confirmPlan')
 const preview=$<HTMLButtonElement>('viewProposal'),run=$<HTMLButtonElement>('planRun')
 const details=$('planDetails'),target=$<HTMLSelectElement>('planTarget'),omit=$<HTMLButtonElement>('excludeLot')
 const locate=$<HTMLButtonElement>('locatePlanTarget'),text=$('planDescription')
 const issues=$('planIssues'),counts=$('planCounts'),status=$('planningStatus'),key=$('planKey')
 const toggle=$<HTMLButtonElement>('togglePlanIssues')
 const lock=$<HTMLButtonElement>('lockLot')
 const layers=$('planLayers'),layerToggle=$('planLayerToggle')
 let current:DistrictCandidate|undefined,step:Stage='roads'
 let lastValid=false
 let focus:Point|undefined
 function showLayers(open:boolean){
  layers.hidden=!open
  layerToggle.setAttribute('aria-expanded',String(open))
 }
 layerToggle.onclick=()=>showLayers(layers.hidden)
 for(const input of layers.querySelectorAll<HTMLInputElement>('[data-plan-layer]'))
  input.oninput=()=>map.layer(input.dataset.planLayer as Layer,input.checked)
 function configureLayers(c?:DistrictCandidate){
  const estate=!!c?.spec.estate,green=!!(c?.street||c?.landscape)
  layerToggle.hidden=!estate&&!green
  if(layerToggle.hidden)showLayers(false)
  $('estateLayers').hidden=!estate
  $('greenLayers').hidden=!green
  const widths=layers.querySelector<HTMLInputElement>('[data-plan-layer="widths"]')!
  widths.disabled=!(c?.street??c?.landscape)?.width
  if(!c?.spec.estate)return
  // A failed revisit may have only the saved geometry, without audited routes.
  for(const input of $('estateLayers').querySelectorAll<HTMLInputElement>('[data-plan-layer]')){
   const layer=input.dataset.planLayer
   input.disabled=layer==='conflicts'?!c.issues.some(i=>i.level==='error'&&i.point):
    !c.estate&&(!c.spec.revisit||layer==='boundary'||layer==='setbacks'||layer==='gates'||layer==='routes')
  }
 }
 function issueVisibility(hidden:boolean){
  const all=current?.issues??[],errors=all.filter(i=>i.level==='error').length,warnings=all.filter(i=>i.level==='warning').length
  toggle.hidden=!all.length
  toggle.classList.toggle('warn',!!(errors||warnings))
  const title=errors?errors+' 个冲突':warnings?warnings+' 项提醒':all.length+' 条说明'
  toggle.innerHTML=title+icon(hidden?'ChevronDown':'ChevronUp')
  toggle.setAttribute('aria-expanded',String(!hidden))
  issues.hidden=hidden
 }
 toggle.onclick=()=>issueVisibility(!issues.hidden)
 function buttons(){
  const c=current,lot=c?.lots[target.selectedIndex-1]
  const hidden=!!c?.fill||stages.indexOf(step)<4||!lot||lot.status==='blocked'
  lock.hidden=hidden||!c?.ready||c.spec.shaded===true||lot.status==='excluded'
  const locked=!!lot&&controls.locked(lot.id)
  lock.innerHTML=icon(locked?'LockOpen':'Lock')+(locked?'解锁':'锁定')
  omit.hidden=hidden
  omit.disabled=lastValid||locked||!controls.canAccept()
  omit.textContent=lot?.status==='excluded'?'恢复并重算':'排除并重算'
  accept.disabled=!c?.ready||c.spec.fill?.mode==='replay'||!controls.canAccept()
  preview.disabled=!c?.items.length&&!c?.landscape?.removed.length&&(!c?.city||!c.ready)||!controls.canAccept()
 }
 function detail(){
  const c=current
  if(!c)return
  const i=target.selectedIndex-1,s=c.network.roads[i],lot=c.lots[i]
  if(c.fill){
   buttons()
   const {parcels,estimate:m}=c.fill,p=parcels[i]
   focus=p?center(p.bounds):undefined
   locate.hidden=!p
   map.show(c,step,p?'parcel-'+i:'')
   text.textContent=p?p.reason+' · '+(p.bounds.maxX-p.bounds.minX+1)+' × '+(p.bounds.maxZ-p.bounds.minZ+1)+' 格':
    '覆盖 '+m.coverage.toFixed(1)+'% · 步道 '+m.walkColumns+' 格 · 变动 '+m.changedColumns+' 列 · 试写 '+m.writes.toLocaleString('zh-CN')+' 次'
   text.title=text.textContent
   return
  }
  if(c.spec.street||c.spec.landscape){
   buttons()
   const r=c.street??c.landscape,link=r?.record.links[i],o=link&&c.items.find(v=>v.id===link.id)
   const audit=r?.width
   focus=o?center(bounds(o)):audit?.sides.find(side=>side.minimum===audit.minimum&&side.point)?.point
   locate.hidden=!focus
   map.show(c,step,o?.id)
   text.textContent=o?o.name+(o.locked?' · 已锁定':'')+' · '+xyz(focus!):
    !r?'请检查下方冲突提示':audit?({road:'整条道路',frontage:'仅本街段',incomplete:'未完成'})[audit.extent]+' · '+
    audit.sides.map(a=>(a.side==='left'?'左':'右')+'侧净宽 '+a.minimum+' 格').join('　')+'　要求 '+audit.required+' 格'+(focus?' · 窄点 '+xyz(focus):''):
    (c.spec.landscape?.kind==='median'?'中央绿带 · 路口退让 ':'沿岸绿化 · 岸线退让 ')+c.spec.landscape!.setback+' 格　跳过或降级 '+r.skippedCount+' 处'
   text.title=text.textContent
   return
  }
  if(c.spec.estate){
   buttons()
   const row=c.access.buildings[i],m=c.estate?.metrics
   const index=i-c.access.buildings.length,gate=c.estate?.evidence.gates[index]
   if(gate){
    focus=gate.gateInsideFoot
    locate.hidden=false
    map.show(c,step,'@gate-'+index)
    const use=gate.use==='vehicle'?'车行门':gate.use==='mixed'?'混合门':'步行门'
    text.textContent=use+' · '+gate.gateKey+' → '+gate.targetRoadId+' · '+gate.buildingIds.length+' 栋经此门 · '+
     ({pass:'已连通',fail:'阻塞',unknown:'待复核'})[gate.status]
    text.title=text.textContent
    return
   }
   focus=row?.entry??c.estate?.record.target
   locate.hidden=!focus
   map.show(c,step,row?.id)
   text.textContent=row?'住宅 '+(i+1)+' 号楼 · '+(row.status==='pass'?row.distance+' 步到人行道':'通路待复核'):
    m?m.rows+' 排 · 最近净距 '+(m.minGap===null?'—':m.minGap+' 格')+' · 覆盖 '+m.coverage.toFixed(2)+'% · 可留空地 '+m.greenPercent.toFixed(1)+'%':'请检查下方冲突提示'
   text.title=text.textContent
   return
  }
  const early=stages.indexOf(step)<3
  const road=step==='roads',selected=early?undefined:road?s:lot
  buttons()
  const buildingId=lot?.buildingId&&c.ids[lot.buildingId]
  const entry=buildingId?c.access.buildings.find(b=>b.id===buildingId)?.entry:undefined
  focus=road?s?.road.points[Math.floor(s.road.points.length/2)]:entry??lot?.entry
  locate.hidden=!focus
  map.show(c,step,selected?.id)
  const {survey,network}=c
  const terrain='可用 '+survey.available+' 格 · 水面 '+survey.water+' 格 · 未知 '+survey.unknown+' 格'
  const summary=early?step==='site'?'原场地 · 可用 '+c.city!.before.available+' 格 · 未知 '+c.city!.before.unknown+' 格':terrain:
   road&&c.city?'分级道路 '+network.roads.length+' 条 · '+terrain:road?'最大纵坡 '+percent(Math.max(0,...network.roads.map(s=>s.grade)))+' · 断头路 '+network.deadEnds.length+' · '+terrain:
   step==='lots'?'选择地块查看临街方向、入口与可建尺寸，可逐块排除。':inspected(c)+(c.spec.revisit?' · 原址复核 '+c.items.length+' 个对象':' · 新增 '+c.items.length+' 个对象和 '+c.marks.length+' 个书签')
  text.textContent=selected?road?grade(s)+(s.detour?' · 绕行'+s.detour:''):
   (step==='lots'?direction(lot)+(lot.reason?' · '+lot.reason:''):description(c,lot)):summary
  text.title=text.textContent
 }
 function pick(id:string){
  if(!current)return
  if(current.estate&&id.startsWith('@gate-')){
   target.selectedIndex=current.access.buildings.length+1+Number(id.slice(6))
   detail()
   return
  }
  const index=current.fill?current.fill.parcels.findIndex((_,i)=>id==='parcel-'+i):
   (current.street?.record.links??current.landscape?.record.links??(current.spec.estate?current.access.buildings:step==='roads'?current.network.roads:current.lots)).findIndex(o=>o.id===id)
  if(index<0)return
  target.selectedIndex=index+1
  detail()
 }
 target.onchange=detail
 locate.onclick=()=>{if(focus)map.locate(focus)}
 omit.onclick=()=>{
  const lot=current?.lots[target.selectedIndex-1]
  if(lot&&!omit.hidden)controls.exclude(lot.id)
 }
 lock.onclick=()=>{
  const lot=current?.lots[target.selectedIndex-1]
  if(lot&&!lock.hidden)controls.lock(lot.id)
 }
 const sequence=():Stage[]=>current?.fill?['lots','buildings']:current?.spec.estate||current?.spec.street||current?.spec.landscape?['buildings']:current?.city?stages:classic
 function stage(s:Stage){
  const c=current
  const steps=sequence()
  if(!steps.includes(s))s=steps[0]
  step=s
  const early=stages.indexOf(s)<3
  const index=steps.indexOf(s),end=s===lastStage(c)
  if($('planStages').childElementCount!==steps.length||steps.length===1)$('planStages').innerHTML=nav(steps)
  $('planning').dataset.step=s
  configureLayers(c)
  key.innerHTML=labels[s].map(item=>'<span>'+item+'</span>').join('')
  if(c?.survey.water)key.innerHTML+='<span class="planWater">水面</span>'
  for(const b of $('planStages').querySelectorAll<HTMLButtonElement>('button')){
   b.disabled=!c
   b.classList.toggle('on',b.dataset.stage===s)
   b.setAttribute('aria-current',b.dataset.stage===s?'step':'false')
  }
  details.hidden=!c
  buttons()
  preview.innerHTML=icon('Eye')+(lastValid?'预览上个方案':'在地图预览')
  preview.title='在编辑器对照'+(lastValid?'上个方案的':'')+titles[s]+'阶段与原场地'
  next.hidden=!c||end;back.hidden=!c||!index
  next.innerHTML='查看'+(titles[steps[index+1]]??'')+icon('ChevronRight')
  accept.hidden=!c||!end
  accept.textContent=c?.spec.revisit?'确认更新街区':'确认加入工程'
  run.className=c?'bordered':'primary'
  issueVisibility(!!c&&(c.city?!c.issues.some(i=>i.level==='error'):end&&!c.issues.some(i=>i.level!=='info')))
  if(!c)return
  if(c.fill&&c.spec.fill){
   const {estimate:m,parcels}=c.fill
   key.textContent=eraNames[c.spec.fill.era]+' · 点击地块查看用途'
   target.hidden=false
   target.innerHTML='<option>全区估算</option>'+parcels.map((p,i)=>'<option>'+lotLabel(i)+' · '+fillNames[p.kind]+'</option>').join('')
   status.textContent=!c.ready?'请先解决填充冲突':end?inspected(c):'地块分配'
   counts.textContent=m.buildings+' 栋 · '+m.shops+' 铺 · '+m.estates+' 院 · '+m.parks+' 园 · 留白 '+m.vacant+' 片'
   accept.textContent=c.spec.fill.mode==='replay'?'只读重放':c.spec.fill.mode==='vacant'?'确认增补空地':'确认填充街区'
   detail()
   return
  }
  if(c.spec.street||c.spec.landscape){
   const r=c.street??c.landscape,land=c.spec.landscape
   $('planStages').querySelector('button')!.textContent=land?landscapeNames[land.kind]:'绿化与铺装'
   status.textContent=!c.ready?'请先解决规划冲突':land?land.kind==='park'?'园路与入口可达':'已复核绿化范围':'双侧通行已复核'
   counts.textContent=r?'乔木 '+r.trees+' 棵 · 灌木 '+r.shrubs+' 株 · 设施 '+r.furniture+' 处':''
   key.textContent='乔木 · 灌木 · 设施'
   target.hidden=false
   const names=new Map(c.items.map(o=>[o.id,o.name]))
   const summary=land?'整个分区':r?.width?.extent==='frontage'?'所在街段':r?.width?.extent==='incomplete'?'净宽未完成':'整条街道'
   target.innerHTML='<option>'+summary+'</option>'+(r?.record.links.map(l=>'<option>'+esc(names.get(l.id)??l.key)+'</option>').join('')??'')
   if(c.spec.tree&&r){
    const id=c.spec.tree.id
    target.selectedIndex=r.record.links.findIndex(l=>l.id===id)+1
    key.textContent='单棵换种 · 保留树形与位置'
   }
   accept.textContent=c.spec.tree?'确认单棵换种':land?'确认更新绿化':'确认更新街道'
   detail()
   return
  }
  const {roads,joins}=c.network
  const length=roads.reduce((n,a)=>n+lengthOf(a.road),0)
  status.textContent=s==='roads'?c.network.connected?'道路已连通':'道路未连通':s==='lots'?
   '排除 '+c.lots.filter(l=>l.status==='excluded').length+' 块':c.ready?'可确认方案':'请先解决冲突'
  counts.textContent=s==='roads'?roads.length+' 条道路 · 总长 '+length+' 格 · 同高连接 '+joins.length+' 处':s==='lots'?
   c.lots.length+' 块地 · 已安排 '+c.lots.filter(l=>l.status==='built').length+' 块 · 留空 '+c.lots.filter(l=>l.status==='available'||l.status==='blocked').length+' 块':actual(c)
  target.hidden=early
  if(early){
   status.textContent=s==='site'?'原场地':s==='land'?'山地与水系':'岸线与群系'
   const measured=s==='site'?c.city!.before:c.survey
   counts.textContent='可建 '+measured.available+' 格 · 岸带退避 '+measured.buffer+' 格 · 保护 '+measured.protected+' 格'
  }else if(c.city&&s==='buildings')status.textContent=inspected(c)
  if(lastValid)status.textContent='试算中止 · 图中为上个方案'
  target.innerHTML=early?'<option>全区</option>':s==='roads'?'<option>全部道路</option>'+roads.map(a=>'<option>'+esc(a.road.name)+'</option>').join(''):
   '<option>全部地块</option>'+c.lots.map((l,i)=>'<option>'+lotLabel(i)+' · '+(l.status==='excluded'?'排除':l.use?uses[l.use]:'空地')+'</option>').join('')
  if(c.spec.estate){
   status.textContent=c.ready?'全院通行已复核':'请先解决小区冲突'
   counts.textContent=c.placed.residential+'/'+c.spec.counts.residential+' 栋 · '+inspected(c)
   key.textContent=c.estate?(c.spec.estate.era?eraNames[c.spec.estate.era]+' · ':'')+'点楼看通路，点院门看服务楼栋':
    c.spec.revisit?'显示已保存场地 · 请查看冲突提示':'请查看冲突提示'
   target.innerHTML='<option>全部住宅</option>'+c.access.buildings.map((_,i)=>'<option>住宅 '+(i+1)+' 号楼</option>').join('')+
    (c.estate?.evidence.gates.map(g=>'<option>院门 · '+esc(g.gateKey)+'</option>').join('')??'')
  }
  detail()
 }
 $('planStages').onclick=e=>{
  const s=(e.target as Element).closest('button')?.dataset.stage as Stage|undefined
  if(s&&current)stage(s)
 }
 back.onclick=()=>stage(sequence()[sequence().indexOf(step)-1])
 next.onclick=()=>stage(sequence()[sequence().indexOf(step)+1])
 issues.onclick=e=>{
  const i=(e.target as Element).closest<HTMLElement>('[data-issue]')?.dataset.issue
  const p=current?.issues[Number(i)]?.point
  if(p)map.locate(p)
 }
 stage('roads')
 return {
  get step(){return step},
  pick,buttons,stage,
  clear(){
   current=undefined;lastValid=false
   map.show();map.survey()
   issues.replaceChildren();counts.textContent=''
   stage('roads')
  },
  show(c:DistrictCandidate,preferred:Stage,id='',fallback=false){
   current=c;lastValid=fallback
   const rank={error:0,warning:1,info:2}
   issues.innerHTML=c.issues.map((issue,i)=>({...issue,i})).sort((a,b)=>rank[a.level]-rank[b.level]).map(({level,message,point,i,suggestion})=>'<div class="planIssue '+(level==='info'?'':'warn')+'" data-level="'+level+'">'+
    (point?'<button type="button" data-issue="'+i+'" title="定位到 '+xyz(point)+'">'+icon('LocateFixed')+'定位</button>':'')+
    '<span>'+esc(message)+(suggestion?'。'+esc(suggestion):'')+'</span></div>').join('')
   issues.scrollTop=0
   stage(preferred)
   if(id)pick(id)
   run.innerHTML=icon('RefreshCw')+'重新规划'
  }
 }
}
