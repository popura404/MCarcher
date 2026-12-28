import {chainage} from '../../engine/graded.ts'
import {escapeHtml as esc} from '../api'
import {icon} from '../ui'
import {previewRoads,grades,gradeColors,structures,xyz,type State} from './state'
import {visible} from './map'

const strategies={direct:'直达',detour:'绕行',bridge:'架桥',tunnel:'穿山'}
const junctions:Record<string,string>={open:'待接通',end:'合法尽端',circle:'回车场',tee:'T 形回车',reserve:'预留延伸',external:'外部接入',
 T:'丁字路口',Y:'Y 形路口',cross:'十字路口',skew:'斜交路口',join:'接入点',loop:'环路',roundabout:'环岛',multi:'多岔路口'}
const fmt=(v:number)=>v.toLocaleString('zh-CN')
const line=(k:string,value:string|number)=>'<div class="rnStat"><span>'+esc(k)+'</span><b>'+esc(typeof value==='number'?fmt(value):value)+'</b></div>'
const card=(action:string,title:string,small:string,cls='',symbol='MapPin')=>'<button type="button" data-go="'+esc(action)+'" class="'+cls+'">'+icon(symbol)+
 '<span>'+esc(title)+'<small>'+esc(small)+'</small></span></button>'
export function report(s:State){
 const c=s.review,roads=previewRoads(s)
 const errors=c?.issues.filter(q=>q.level==='error').length??0
 const controls={summary:'复核',roads:'道路',nodes:'接点'}
 const tabs='<div class="rnTabs">'+Object.entries(controls).map(([k,v])=>
  '<button type="button" class="'+(s.tab===k?'on':'')+'" data-go="tab:'+k+'">'+v+(k==='summary'?(errors?' '+errors:''):' '+(k==='roads'?roads.length:c?.graph.nodes.length??0))+'</button>').join('')+'</div>'
 const detail=roads.map((r,i)=>{
  if(!visible(s,r))return ''
  const n=r.network
  const text=(n?.grade??'未分级')+' · '+r.name
  const label='第 '+(n?.layer??0)+' 层 · Y'+r.points[0].y+' · 宽 '+(r.width+2*r.sidewalk)+' · '+Math.round(chainage(r))+' 格'
  return card('road:'+i,text,label,s.focus===r.id?'on':'','Route')+
   (s.focus===r.id?'<div class="rnDetail"><p>'+esc(r.id)+(n?' · '+esc(n.spans.map(t=>structures[t.kind]+' '+t.from.toFixed()+'–'+t.to.toFixed()).join('，')):'')+
   '</p>'+(!s.request&&s.project.objects.some(o=>o.id===r.id&&!o.locked)?
    '<button type="button" class="bordered" data-go="edit:'+i+'">编辑此路</button>':'')+'</div>':'')
 }).join('')
 const empty='<p>当前范围或筛选条件下没有道路。</p>'
 if(s.tab==='roads')return tabs+(detail||empty)
 if(s.tab==='nodes')return tabs+((c?.graph.nodes??[]).map((v,i)=>{
  if(!roads.some(r=>v.roads.includes(r.id)&&visible(s,r)))return ''
  return card('node:'+i,(junctions[v.kind]??v.kind)+' · '+v.arms+' 臂','第 '+v.layer+' 层 · '+xyz(v)+' · '+v.id)
 }).join('')||'<p>请先试算或巡检当前范围。</p>')
 if(!c)return tabs+'<section class="rnBox"><h3>道路等级</h3>'+Object.entries(grades).map(([g,t])=>
  '<div class="rnKey"><i style="background:'+gradeColors[g as keyof typeof gradeColors]+'"></i>'+esc(t)+'</div>').join('')+
  '<p>右键拖动平移，滚轮缩放。可按等级和层号查看重叠道路。</p></section>'+detail
 const title=errors?'有 '+errors+' 项需要处理':c.ready?'试算通过':'巡检完成'
 const titleRow='<div class="rnBox"><strong class="'+(errors?'warn':'rnPass')+'">'+icon(errors?'MapPin':'ShieldCheck')+' '+title+'</strong>'+
  line('道路 / 接点',roads.length+' / '+c.graph.nodes.length)+line('挖方 / 填方',fmt(c.cut)+' / '+fmt(c.fill))+
  line('桥墩 / 结构区间',c.piers+' / '+fmt(c.works))+
  (c.access?.checked?line('入口通行',c.access.passed+' / '+c.access.checked):'')+
  (c.batches.length?line('试写 / 批次',fmt(c.batches.reduce((n,b)=>n+b.writes,0))+' / '+c.batches.length):'')+'</div>'
 const issues=c.issues.map((v,i)=>card('issue:'+i,v.message+(v.count&&v.count>1?' × '+v.count:''),xyz(v.point)+(v.suggestion?' · '+v.suggestion:''),v.level==='error'?'warn':'')).join('')
 const routes=c.routes.map((r,i)=>card('route:'+i,({vehicle:'车行',freight:'货运',walk:'步行'})[r.mode]+' · '+(r.reachable?'可达 '+r.length+' 格':'未连通'),r.id+' · '+r.roads.length+' 段',s.highlight===i?'on':'','Route')).join('')
 const choices=c.alternatives.map((v,i)=>card('option:'+i,strategies[v.strategy]+(v.chosen?' · 已选':v.feasible?' · 可用':' · 未采用'),v.reason??v.length+' 格 · 代价 '+fmt(v.cost),v.chosen?'rnPass':'','Map')).join('')
 const edits=c.changes.map(v=>{
  const name=roads.find(r=>r.id===v.id)?.name??s.project.objects.find(o=>o.id===v.id)?.name??v.id
  const list=(info:string,ids:string[])=>ids.length?'<p>'+info+' · '+esc(ids.map(id=>s.project.objects.find(o=>o.id===id)?.name??id).join('、'))+'</p>':''
  return '<div class="rnDetail">'+line(name,v.from+' → '+v.to)+'<small>断面宽度 '+v.before+' → '+v.after+' 格</small>'+
   list('失效接点',v.invalidated)+list('临近地块',v.buildings)+list('影响入口',v.entrances)+'</div>'
 }).join('')
 return tabs+titleRow+issues+(routes?'<h3>路线检查</h3>'+routes:'')+(choices?'<h3>选线比较</h3>'+choices:'')+(edits?'<h3>修改影响</h3>'+edits:'')
}
