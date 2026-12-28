import {materialIndex} from './material-search'
import {type Project} from './model'
import {type InstanceItem} from './palette'
import {dialog,check,get,materials,input,badge,btn} from './ui'
import {$,escapeHtml as esc} from './api'
export function paletteDialog(p:Project,o:InstanceItem,choose:(i:number,linked:boolean)=>void){
 const t=o.template
 const counts=new Uint32Array(t.palette.length)
 for(let i=1;i<t.blocks.length;i+=2)counts[t.blocks[i]]++
 const slots=t.palette.map((state,index)=>({state,index,count:counts[index],name:materials[state.split('[')[0]]||''})).filter(s=>s.count).sort((a,b)=>b.count-a.count)
 const copies=p.objects.filter(s=>s.kind==='prefab'&&!s.locked&&s.template===t).length
 const linked=copies>1||p.library.includes(t)
 const filter=input('match','','search','placeholder="筛选名称或状态 ID" aria-label="筛选投影方块"')
 dialog('替换投影材质','<p>'+esc(o.name)+' · '+slots.length+' 种原始状态。选择一行后从方块库中选新材质，转向属性会跟随投影变换。</p>'+
 (linked?'<label class="row">'+check('linked',false)+'同步到同源的 '+copies+' 份未锁定投影和库中原件</label>':'')+
 '<div id="slotSearch">'+filter+'</div><div class="scrollbox" id="slotRows"></div><small id="slotStatus"></small>','关闭')
 const rows=$('slotRows'),index=materialIndex()
 function redraw(){
  const q=get('match').value.trim().toLowerCase()
  const words=q.split(/\s+/)
  const filtered=slots.filter(a=>{
   const id=a.state.split('[')[0]
   return index.matches(id.split(':')[0],index.text(id,a.name+' '+a.state,p.catalog?.terms?.[id]),words)
  })
  rows.innerHTML=filtered.slice(0,150).map(a=>'<div class="row">'+badge(a.state)+btn('slot:'+a.index,'',a.name+'　'+a.state,a.state,'slotName')+'<small>'+a.count+' 格</small></div>').join('')
  $('slotStatus').textContent=filtered.length>150?'显示前 150 种，请筛选以缩小范围。':'匹配 '+filtered.length+' 种。只替换这个原始状态。'
 }
 get('match').oninput=redraw
 rows.onclick=e=>{
  const b=(e.target as Element).closest<HTMLButtonElement>('button')
  if(b)choose(Number(b.dataset.do!.split(':')[1]),linked&&get('linked').checked)
 }
 redraw()
}
