import {escapeHtml as esc,errorText,invoke} from '../api'
import {icon,modal} from '../ui'
import {checkRiverEntries,packList,type RiverEntry} from '../../world/packs.cjs'
import type {CatalogData} from '../model'
import type {RiverSegment} from '../terrain/tool-types'
import {riverNames} from '../terrain/river-presets'
import {bankHeight,riverDepth} from '../terrain/river-layout'
import {validateRiverSegment} from '../terrain/tool-schema'

const key='mcarcher.river-presets.v1'

function miniature(s:RiverSegment){
 const l=s.left.width,w=s.width,r=s.right.width
 const rise=(side:'left'|'right',n:number)=>bankHeight(s[side],n)??1
 const bed=Array.from({length:w},(_,i)=>riverDepth(s,i-Math.floor(w/2)))
 const tall=Math.max(1,...Array.from({length:l},(_,i)=>rise('left',i+1)),...Array.from({length:r},(_,i)=>rise('right',i+1)))
 const path=(x:number,h:number[])=>h.map((y,i)=>'M'+(x+i)+' 0v'+y+'h1V0Z').join('')
 return '<svg viewBox="0 '+(-tall-1)+' '+(l+w+r)+' '+(tall+s.depth+2)+'" preserveAspectRatio="none" aria-hidden="true">'+
  '<path fill="#83e0b1" d="'+path(0,Array.from({length:l},(_,i)=>-rise('left',l-i)))+'"/>'+
  '<path fill="#579fdf" d="'+path(l,bed)+'"/>'+
  '<path fill="#ffcd83" d="'+path(l+w,Array.from({length:r},(_,i)=>-rise('right',i+1)))+'"/>'+
  '<path stroke="#c1ddfa" vector-effect="non-scaling-stroke" d="M0 0H'+(l+w+r)+'"/></svg>'
}

export function openRiverLibrary(read:()=>RiverSegment,apply:(value:RiverSegment)=>void,catalog?:CatalogData){
 const dialog=document.createElement('dialog')
 dialog.id='rvShelf'
 dialog.setAttribute('aria-labelledby','rvShelfTitle')
 dialog.innerHTML='<div class="heading"><h2 id="rvShelfTitle">河道预设库</h2>'+
  '<button id="rvShelfClose" aria-label="关闭">'+icon('X')+'</button></div>'+
  '<div class="content"><form><input id="rvPresetName" autofocus required maxlength="48" placeholder="为当前河段命名" aria-label="预设名">'+
  '<button class="primary" id="rvSavePreset">'+icon('Save')+'保存当前段</button></form>'+
  '<p>保存断面、两岸、设施和自然参数。应用时保留控制点、水位和种子。</p>'+
  '<div class="heading"><b id="rvLocalCount"></b><button id="rvExportAll">'+icon('Download')+'导出全部本机预设</button></div>'+
  '<input id="rvPresetQuery" type="search" placeholder="搜索预设名称或来源" aria-label="搜索河道预设">'+
  '<div id="rvPresets" class="scroll"></div><p id="rvShelfNote" role="status"></p>'+
  '<small>导出的 ZIP 可在「扩展包」中导入。启用后，包内预设会出现在这里。</small></div>'
 document.body.append(dialog)
 const get=<T extends HTMLElement=HTMLElement>(id:string)=>dialog.querySelector<T>('#rv'+id)!
 const input=get<HTMLInputElement>('PresetName'),note=get('ShelfNote'),list=get('Presets')
 const save=get<HTMLButtonElement>('SavePreset'),all=get<HTMLButtonElement>('ExportAll')
 const query=get<HTMLInputElement>('PresetQuery')
 const report=(message:string,error=false)=>{note.textContent=message;note.classList.toggle('error',error)}
 const fail=(e:unknown)=>report(errorText(e),true)
 const close=()=>dialog.close()
 get('ShelfClose').onclick=close
 modal.addEventListener('close',close,{once:true})
 dialog.onclose=()=>{modal.removeEventListener('close',close);dialog.remove()}
 let local:RiverEntry[]=[],pending=''
 const enabled=(packList()??[]).flatMap(p=>p.enabled&&p.manifest.riverPresets?
  p.manifest.riverPresets.map(entry=>({entry,source:p.manifest.title})):[])
 try{
  const raw:unknown=JSON.parse(localStorage.getItem(key)??'[]')
  if(!Array.isArray(raw)||raw.length)checkRiverEntries(raw)
  local=raw
 }catch(e){fail(e);save.disabled=true}
 function commit(next:RiverEntry[]){
  if(next.length)checkRiverEntries(next)
  localStorage.setItem(key,JSON.stringify(next))
  local=next
  pending=''
  render()
 }
 async function share(entries:RiverEntry[]){
  try{
   const file=await invoke<string|null>('export',{kind:'riverPack',bytes:entries})
   if(file)report('扩展包已保存至 '+file)
  }catch(e){fail(e)}
 }
 function render(count=24){
  get('LocalCount').textContent='本机 '+local.length+'　·　扩展包 '+enabled.length
  all.disabled=!local.length
  const rows=[...local.map(entry=>({entry,source:''})),...enabled]
  query.hidden=rows.length<=8&&!query.value
  const term=query.value.trim().toLowerCase()
  const hits=rows.map(({entry,source},i)=>({entry,source,i})).filter(({entry,source})=>
   !term||(entry.name+' '+source).toLowerCase().includes(term))
  list.innerHTML=hits.slice(0,count).map(({entry,source,i})=>{
   let summary=''
   try{
    const s=validateRiverSegment(entry.segment,undefined,true)
    summary=miniature(s)+'<div><strong>'+esc(entry.name)+'</strong><small>'+riverNames[s.preset]+' · 宽 '+s.width+' / 深 '+s.depth+
     (s.profile?' · 手绘':'')+(s.left.steps||s.right.steps?' · 阶梯':'')+'</small>'
   }catch(e){summary='<div><strong>'+esc(entry.name)+'</strong><small class="warn">'+esc(errorText(e))+'</small>'}
   return '<section data-preset-row="'+i+'">'+summary+(source?'<small>'+esc(source)+'</small>':'')+'</div>'+
    (source?'':'<button data-act="export" title="导出此预设为扩展包" aria-label="导出此预设">'+icon('Download')+'</button>'+
     '<button data-act="remove" title="删除本机预设" aria-label="删除本机预设">'+icon('Trash2')+'</button>')+
    '<button data-act="apply" class="bordered">应用到当前段</button></section>'
  }).join('')||(term?'<p>没有匹配的预设。</p>':'<p>还没有自定义预设。输入名称即可保存当前段。</p>')
  if(hits.length>count){
   const more=document.createElement('button')
   more.textContent='查看更多 · 剩余 '+(hits.length-count)+' 个'
   more.onclick=()=>render(count+24)
   list.append(more)
  }
  list.onclick=e=>{
   const button=(e.target as Element).closest<HTMLButtonElement>('button[data-act]')
   if(!button)return
   const i=Number(button.closest<HTMLElement>('section')!.dataset.presetRow)
   const {entry}=rows[i]
   try{
    switch(button.dataset.act){
     case 'apply':apply(validateRiverSegment(entry.segment,catalog));close();break
     case 'export':void share([entry]);break
     case 'remove':
      if(pending!=='remove'+i){pending='remove'+i;report('再次点击删除按钮，将移除本机预设「'+entry.name+'」。',true);return}
      commit(local.filter((_,j)=>j!==i));report('已删除「'+entry.name+'」')
    }
   }catch(e){fail(e)}
  }
 }
 input.oninput=()=>{pending='';report('')}
 query.oninput=()=>{pending='';report('');render();list.scrollTop=0}
 all.onclick=()=>void share(local)
 dialog.querySelector('form')!.onsubmit=e=>{
  e.preventDefault()
  if(save.disabled)return
  try{
   const name=input.value.trim()
   if(!name)throw Error('请给当前河段起一个名字')
   const entry={name,segment:validateRiverSegment(read(),catalog)}
   const idx=local.findIndex(s=>s.name===name)
   if(idx>=0&&pending!=='save'+idx){pending='save'+idx;report('再次点击保存将覆盖本机预设「'+name+'」。',true);return}
   query.value=''
   commit([entry,...local.filter((_,j)=>j!==idx)])
   input.value=''
   list.scrollTop=0
   report('已保存「'+name+'」')
  }catch(e){fail(e)}
 }
 render()
 dialog.showModal()
}
