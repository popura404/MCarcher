import {$,escapeHtml as esc} from '../api'
import {bounds,center,type Item} from '../model'
import {icon} from '../ui'
import {choiceNotes} from '../city/comparison'
import {forecast} from './impact'
import type {DistrictCandidate,DistrictRevision} from '../urban/types'
import {lotLabel,uses,fillNames} from './diagram'
import {eraNames} from '../estate/spec'
import {fillStreets} from '../infill/types'
import type {planningMap} from './map'
import {purposes} from './choices'

export const reportFields='<details id="planReport" hidden><summary><span id="planMetrics"></span><span>复核明细'+icon('ChevronDown')+'</span></summary><div id="planReportBody"></div></details>'
const change=(a:number,b:number)=>a+' → '+b
const num=(n:number)=>n.toLocaleString('zh-CN')
const categories={affected:'受影响',changed:'修改',added:'新增',removed:'移除',retained:'保留'}
function compareEstates(c:DistrictCandidate){
 const choice=c.estateComparison
 if(!choice||!c.estate||!c.spec.estate)return ''
 const {layout,result}=choice,style=layout==='rows'?'行列':'错列',m=c.estate.metrics
 const current=layout==='rows'?'错列':'行列'
 const details='reason' in result?'两种布局中仅当前方案通过。'+style+'未通过，'+esc(result.reason):
  '可选'+style+' · '+result.metrics.rows+' 行 × '+result.metrics.columns+' 列 · 最小楼距 '+result.metrics.minGap+
  ' 格 · 绿地 '+result.metrics.greenPercent.toFixed(2)+'% · 可达 '+result.passed+' 栋 · 最远 '+result.longest+
  ' 步 · 试写 '+num(result.writes)+' 次。可在左侧切换布局后重新试算。'
 return '<p data-estate-comparison>当前'+current+' · '+m.rows+' 行 × '+m.columns+' 列 · '+c.spec.estate.gates.length+
  ' 道院门</p><p>'+details+'</p>'
}
const compared=(c:DistrictCandidate,previous?:DistrictCandidate)=>{
 const d=c.diff!
 if(c.spec.street||c.spec.landscape)return (c.spec.landscape?'绿化':'街道')+' · 新增 '+d.added.length+'　修改 '+d.changed.length+'　移除 '+d.removed.length+'　保留 '+d.retained.length
 if(c.spec.estate)return (previous?.spec.estate?.gates.some((gate,i)=>gate.offset!==c.spec.estate!.gates[i]?.offset)?'移门':'小区')+
  ' · 修改 '+d.changed.length+' 项'+(d.added.length?'　新增 '+d.added.length+' 项':'')+(d.removed.length?'　移除 '+d.removed.length+' 项':'')+'　保留 '+d.retained.length+' 项　可达 '+change(d.accessBefore,c.access.passed)
 if(c.city&&!c.ready&&!c.items.length)return '试算未完成 · 受影响 '+d.affected.length+' 项 · 保留原方案'
 if(c.spec.revisit&&!d.accessBefore)return '原址复核 '+c.items.length+' 项　可达 '+c.access.passed+'　变化 '+(d.added.length+d.changed.length+d.removed.length)+' 项'
 const counts=purposes.filter(k=>c.placed[k]!==d.before[k]).map(k=>uses[k]+' '+change(d.before[k],c.placed[k]))
 return [...counts,'楼距 '+change(d.gapBefore,d.gapAfter),'可达 '+change(d.accessBefore,d.accessAfter),
  '保留 '+d.retained.length,'受影响 '+d.affected.length].join('　')
}
export function planningReport(map:ReturnType<typeof planningMap>,original:Item[]){
 const report=$<HTMLDetailsElement>('planReport'),metrics=$('planMetrics'),body=$('planReportBody')
 function clear(){report.open=false;report.hidden=true;body.replaceChildren()}
 function show(c:DistrictCandidate,previous?:DistrictCandidate){
  report.hidden=false
  const {diff,construction,access,batches,survey}=c
  const owners=new Map([...original,...(previous?.items??[]),...c.items].map(o=>[o.id,o]))
  const count=batches.length+' 批 · '+c.items.length+' 项'
  const total=construction?.writes??batches.reduce((n,b)=>n+b.writes,0)
  metrics.textContent=diff?compared(c,previous):count+'　已试写 '+num(total)+' 次　可用 '+num(survey.available)+' 格'
  metrics.title=metrics.textContent;metrics.classList.toggle('warn',!!diff?.affected.length)
  const locate=(id:string)=>{
   const name=owners.get(id)?.name??id
   return '<button type="button" data-reference="'+esc(id)+'">'+icon('LocateFixed')+esc(name)+'</button>'
  }
  const stats='<p>入口可达 '+access.passed+'　阻断 '+access.failed+'　未知 '+access.unknown+'　无资料 '+access.notApplicable+'　未完成 '+access.incomplete+'</p>'
  const status={pass:'通过',unknown:'未知',fail:'阻断',not_applicable:'无入口资料'}
  const problems=access.buildings.filter(b=>b.status!=='pass').map(b=>'<span>'+status[b.status]+locate(b.id)+'</span>').join('')
  const halted=c.city&&!c.ready&&!c.items.length
  const changes=diff?Object.entries(categories).filter(([k])=>!halted||k==='affected').map(([k,label])=>{
   const ids=diff[k as keyof typeof categories]
   return '<details><summary>'+label+' '+ids.length+' 项</summary>'+ids.map(locate).join('')+'</details>'
  }).join(''):''
  const m=c.estate?.metrics
  const g=c.street??c.landscape
  const f=c.fill?.estimate,e=c.spec.estate
  const pin=e?.generator??c.spec.parameterPack
  const source=pin?' · '+esc(pin.ref)+' · '+esc(pin.version)+' · '+esc(pin.digest.slice(0,12))+'…':''
  const goals=f&&c.fill?f.buildings+' 栋 · 沿街 '+f.frontages+' 栋 · '+f.shops+' 间底商 · '+f.estates+' 院 · 覆盖 '+f.coverage.toFixed(2)+
   '% · 新增步道 '+num(f.walkColumns)+' 格 · 修改 '+num(f.changedColumns)+' 列 · '+f.parks+' 座公园 · '+f.parking+' 处停车 · '+f.activity+' 处活动场'+
   source+(c.fill.street?' · 院内绿化和设施 '+fillStreets(c.fill).reduce((n,s)=>n+s.links.length,0)+' 件':'')+
   '</p><details><summary>用地安排与留白原因</summary>'+c.fill.parcels.map((p,i)=>'<p>'+lotLabel(i)+' · '+fillNames[p.kind]+(p.roadId?' · '+esc(p.roadId):'')+' · '+esc(p.reason)+
    '　X '+p.bounds.minX+'　Z '+p.bounds.minZ+'</p>').join('')+'</details><p>':
   g?'乔木 '+g.trees+' / '+g.target+' 棵 · 登记 '+(g.registeredTrees??g.trees)+' 棵'+(g.treesComplete===false?' · 核验未完成':'')+
   ' · 灌木 '+g.shrubs+' 株 · 设施 '+g.furniture+' 处'+source+
   (g.coverage?' · 树冠投影 '+g.coverage.canopy+' / '+g.coverage.area+' 格，限 '+g.coverage.limit+' 格':'')+
   (g.width?' · 人行道净宽 '+g.width.minimum+' 格，要求 '+g.width.required+' 格 · '+
    (g.width.extent==='frontage'?'局部街段':g.width.extent==='road'?'整路':'未完成')+
    (g.width.minimumSide?' · 最窄位置在'+({left:'左侧',right:'右侧',both:'两侧'})[g.width.minimumSide]:''):'')+
   (c.spec.landscape?.kind==='park'?' · 园路净宽下限 '+c.spec.landscape.clearWidth+' 格':'')+
   (c.spec.landscape?.promenade?' · 滨水步道净宽下限 '+c.spec.landscape.clearWidth+' 格':'')+
   (g.skippedCount?'</p><details><summary>跳过 '+g.skippedCount+' 处，显示前 '+g.skipped.length+' 处</summary>'+
    g.skipped.map(s=>'<p>X '+s.x+'　Z '+s.z+' · '+esc(s.reason)+'</p>').join('')+'</details><p>':''):
   m&&c.estate?(e?.era?eraNames[e.era]:'住宅小区')+source+' · 组团 '+c.estate.record.groups.map(g=>g.length).join(' + ')+' 栋 · 主体覆盖 '+m.coverage.toFixed(2)+
   '% · 绿地 '+m.greenPercent.toFixed(2)+'% · 最小楼距 '+(m.minGap??'—')+' 格 · 步道宽 '+(e?.walk?.mainWidth??3)+' / '+(e?.walk?.branchWidth??3)+' 格'+
   ' · 院界 X '+e!.boundary.minX+' 至 '+e!.boundary.maxX+'，Z '+e!.boundary.minZ+' 至 '+e!.boundary.maxZ+
   ' · 主门偏移 '+e!.gates[0].offset+' 格（'+({south:'南',north:'北',west:'西',east:'东'})[e!.gates[0].side]+'侧）'+
   (c.estate.removed?.length?' · 确认将撤出 '+c.estate.removed.map(locate).join(' '):'')+
   ' · 含入口 '+m.builtCoverage.toFixed(2)+'% · 估算容积率 '+m.floorRatio.toFixed(2)+' · 最远 '+Math.max(0,...access.buildings.map(b=>b.distance??0))+
   ' 步 · 采样 '+num(c.estate.evidence.stats.samples)+' 格':c.spec.shaded?'商住楼 '+c.placed.residential+'/'+c.spec.counts.residential+' 栋　底商 '+c.placed.residential*4+
   ' 间　行道树 '+c.lots.reduce((n,l)=>n+(l.trees?.length??0),0)+' 株':
   purposes.map(k=>uses[k]+' '+c.placed[k]+'/'+c.spec.counts[k]+' · 缺 '+c.shortfall[k]).join('　')
  const costs=batches.map((b,i)=>'<p>第 '+(i+1)+' 批　'+(b.tiles?locate(b.ids[0])+' '+b.tiles.count+' 个区块':b.ids.length+' 项')+' · 估算 '+num(b.estimated)+' 格 · 试写 '+num(b.writes)+' 次</p>').join('')
  const terrain='已读 '+num(survey.chunks)+' 区块　可用 '+num(survey.available)+' 格　水面 '+num(survey.water)+' 格　未知 '+num(survey.unknown)+' 格'
  const work=construction?'<p>'+(c.city?'总挖方 ':'路面挖方 ')+num(construction.cut)+' 格 · 填方 '+num(construction.fill)+' 格 · 道路 '+num(construction.roadColumns)+' 列 · 建筑 '+num(construction.footprintColumns)+' 列</p>':''
  const routes=c.estate?compareEstates(c):c.alternatives?'<details><summary>路网比较 · '+c.alternatives.length+' 组</summary>'+
   (c.spec.excludedLotIds.length?'<p>按选路时的完整地块比较，选定后再排除指定地块。</p>':'')+
   c.alternatives.map((r,i)=>'<p>第 '+(i+1)+' 组 · '+(r.selected?'已选':r.ready?'备选':'未通过')+' · '+
    (r.connected?'连通':'未连通')+' · 可达 '+r.passed+' · 少建 '+r.missing+' · 挖填 '+num(r.earthwork)+
    ' 格 · 可用地块 '+num(r.usable)+' 格</p>').join('')+'</details>':''
  const decisions=c.city?choiceNotes(c.city.scores):[]
  const environment=c.city?'<details><summary>联合方案比较 · '+c.city.scores.length+' 组</summary>'+
   c.city.scores.map((s,i)=>'<p>第 '+(s.variant+1)+' 组 · '+(s.selected?'当前方案':s.ready?'备选':'淘汰')+
    ' · 可达 '+s.passed+' · 少建 '+s.missing+' · 步行绕行 '+num(s.walkDetour)+' 格 · 挖填 '+num(s.earthwork)+
    ' 格 · 桥 '+s.bridge+' 格 · 隧道 '+s.tunnel+' 格 · 墩 '+s.piers+' 组 · 绿地占用 '+num(s.greenLoss)+' 格</p>'+
    '<p>'+esc(decisions[i])+'</p>'+s.reasons.map(i=>'<p class="warn">'+esc(i.message)+'</p>').join('')).join('')+'</details>'+
   '<p>已核实货运 '+c.city.routes.filter(r=>r.mode==='freight'&&r.reachable).length+' 条 · 步行 '+
   c.city.routes.filter(r=>r.mode==='walk'&&r.reachable).length+' 条 · 保护 '+survey.protected+' 格</p>':routes
  body.innerHTML=halted?'<p>冲突中止了试算，未生成可提交结果。</p>'+changes+'<p>'+terrain+'</p>':(diff?'<p>'+esc(compared(c,previous))+'</p>':'')+'<p>'+goals+'</p>'+stats+problems+changes+
   '<p>'+terrain+'</p>'+work+environment+'<p>'+count+'　共试写 '+num(total)+' 次</p>'+costs+
   '<p>试算仅在临时草稿中进行。确认整片后，仍需单独导出或进行施工预检。</p>'
  body.scrollTop=0
  body.onclick=e=>{
   const id=(e.target as Element).closest<HTMLElement>('[data-reference]')?.dataset.reference
   const o=id&&owners.get(id)
   if(o)map.locate(o.kind==='road'?o.points[Math.floor(o.points.length/2)]:center(bounds(o)))
   else if(id){
    const lot=c.lots.find(l=>l.id===id)??previous?.lots.find(l=>l.id===id)
    if(lot)map.locate(lot.entry)
   }
  }
 }
 function pending(c:DistrictCandidate,read:()=>DistrictRevision){
  const owners=new Map(c.items.map(o=>[o.id,o]))
  const vacant=new Map(c.lots.map((l,i)=>[l.id,'空地 · '+lotLabel(i)]))
  body.querySelector('[data-estimate]')?.remove()
  let estimate
  try{estimate=forecast(c,read())}
  catch{
   metrics.textContent='调整待复核 · 请补全参数或完成框选'
   metrics.title=metrics.textContent
   return
  }
  const {all,outside,locked,routes}=estimate
  const group=(value:string,ids:string[])=>!ids.length?'':'<details><summary>'+value+' '+ids.length+' 项</summary>'+
   ids.map(id=>'<button type="button" data-reference="'+esc(id)+'">'+icon('LocateFixed')+
    esc(owners.get(id)?.name??vacant.get(id)??id)+'</button>').join('')+'</details>'
  metrics.textContent=all.length?'预计复查 '+all.length+' 项 · 跨界 '+outside.length+' · 涉及锁定 '+locked.length+' · 通路 '+routes:'调整待试算 · 将复核新地块和通路'
  metrics.title=metrics.textContent
  metrics.classList.toggle('warn',!!(outside.length||locked.length))
  const notice=document.createElement('section')
  notice.dataset.estimate=''
  notice.innerHTML='<p>按上次依赖估算。跨界或锁定项只复查，实际更改在试算后列出。</p>'+
   group('跨界依赖',outside)+group('涉及锁定',locked)+group('预计复查',all)+'<p>上次结果</p>'
  body.prepend(notice)
  body.scrollTop=0
 }
 return {clear,show,pending}
}
