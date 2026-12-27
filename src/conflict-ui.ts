import {btn,dialog,close,select,val,modal} from './ui'
import {escapeHtml as esc} from './api'
import {keepZone,type Clashes,type Clash,type Confirmed} from './conflicts'
import type {Zone} from './model'
const labels={entity:'含方块实体',changed:'存档里有手改',door:'门的上下半不匹配'}
export function showConflicts(c:Clashes,locate:(row:Clash)=>void,retry:(zones:Zone[],accepted:Confirmed)=>Promise<unknown>){
 const list=c.rows.map((r,i)=>{
  const choices:Record<string,string>={keep:'保留存档'}
  if(r.kind==='changed'&&!r.biome)choices.replace='采用设计'
  const old=r.previous?'<small>上次设计</small><code>'+esc(r.previous)+'</code>':''
  return '<article><div class="row">'+btn('issue:'+i,'MapPin',[r.x,r.y,r.z].join(' / '),'前往这个方块','bordered')+
   '<strong>'+(r.biome?'群系已变化':labels[r.kind])+'</strong>'+select('answer'+i,'keep',choices)+'</div><div class="clashStates">'+old+'<small>目前存档</small><code>'+esc(r.actual)+'</code><small>本次设计</small><code>'+esc(r.next)+'</code></div></article>'
 }).join('')
 const info='<p>发现 '+c.count+' 处冲突，已暂停导出。保留存档会添加可撤销的保护区，采用设计只允许覆盖本次核对过的普通方块。点击坐标可退出并定位。</p>'+
  (c.rows.some(r=>r.kind==='door')?'<p class="warn">门的上下半需同时施工。请调整选区或成对保留。</p>':'')+
  (c.count>c.rows.length?'<p>当前显示前 '+c.rows.length+' 处，重新检查后可处理余下位置。大量冲突建议先框选保护。</p>':'')
 dialog('复核存档变化',info+'<div class="conflictList scrollbox">'+list+'</div>','按选择重新检查',async()=>{
  const confirmed:Confirmed={},zones=new Map<string,Zone>()
  for(const [i,r] of c.rows.entries()){
   if(r.kind==='changed'&&!r.biome&&val('answer'+i)==='replace')confirmed[[r.x,r.y,r.z].join()]=r.actual
   else{
    const z=keepZone(r)
    zones.set([z.minX,z.minY,z.maxY,z.minZ].join(),z)
   }
  }
  close()
  await retry([...zones.values()],confirmed)
  return false
 })
 for(const b of modal.querySelectorAll<HTMLButtonElement>('[data-do^="issue:"]')){
  b.onclick=()=>{close();locate(c.rows[Number(b.dataset.do!.split(':')[1])])}
 }
}
