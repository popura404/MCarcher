import type {Viewport} from './viewport'
import {bounds,limit,type Bounds,type Item,type Project,type View} from './model'
import {escapeHtml as esc,$} from './api'
import {icon,modal} from './ui'

const button=(key:string,glyph:string,text:string,cls='')=>'<button type="button" data-preview="'+key+'" class="'+cls+'">'+icon(glyph)+text+'</button>'
let showing=false,documentView:View|undefined
export const isPreviewing=()=>showing
export const savedView=(vp:Viewport)=>documentView??vp.view

/** Reuse the editor's streamed tiles and local models. The real project,
 * document history and selected design IDs never become preview state. */
export function previewProposal(vp:Viewport,p:Project,objects:Item[],options:{building?:boolean;cut?:number}={}){
 if(showing||!modal.open||vp.project!==p)throw Error('工程已变化，请重新复核')
 const changes=objects.filter((o,i)=>o!==p.objects[i])
 if(!changes.length)throw Error('请先勾选一项改动')
 const footprints=changes.map(bounds)
 const extent={...footprints[0]}
 for(const b of footprints){
  for(const k of ['minX','minY','minZ'] as const)extent[k]=Math.min(extent[k],b[k])
  for(const k of ['maxX','maxY','maxZ'] as const)extent[k]=Math.max(extent[k],b[k])
 }
 const initial={view:vp.view,original:vp.original,overlay:vp.overlay,progress:vp.onProgress,world:vp.world}
 const draft:Project={...p,objects}
 const shell=document.createElement('section')
 const targets=changes.map((o,i)=>'<option value="'+i+'">'+(i+1)+' · '+esc(o.name.slice(0,40))+'</option>').join('')
 shell.id='mapPreview'
 shell.innerHTML='<div class="previewBar"><b>'+(options.building?'建筑预览':'提案预览')+'</b><select id="previewTarget" aria-label="查看提案中的对象"><option value="-1">全部改动 · '+changes.length+' 项</option>'+targets+'</select>'+
  button('fit','Focus','聚焦')+'<i class="sep"></i>'+button('map','Map','俯视')+button('3d','Box','三维')+
  '<i class="sep"></i>'+button('before','Eye','查看原设计')+button('return','ChevronRight',options.building?'返回设计':'返回复核','primary')+'</div>'+
  '<div class="previewNote"><b id="previewState"></b><span id="previewKeys"></span><span id="previewLoading"></span></div>'+
  '<label class="previewSlice"><span id="previewHeight">全部高度</span><input id="previewCut" aria-label="预览剖切高度" type="range" step="1"></label>'
 showing=true;documentView=initial.view
 document.body.classList.add('preview-mode')
 modal.append(shell)
 const control=(key:string)=>shell.querySelector<HTMLButtonElement>('[data-preview="'+key+'"]')!
 const target=$<HTMLSelectElement>('previewTarget'),slice=$<HTMLInputElement>('previewCut')
 const view=vp.view={...initial.view,angle:.42,pitch:.71,cut:null as number|null}
 let prior=false
 vp.original=false
 vp.overlay=()=>{}
 vp.onProgress=()=>{
  initial.progress()
  const n=vp.queue.length+vp.pending.size
  $('previewLoading').textContent=n?'加载 '+n+' 个区块':vp.decorations.working?'加载模型':''
 }
 const threeMin=()=>Math.max(4,vp.W/290)
 function mode(kind:'map'|'3d'){
  const d=kind==='3d'&&!!vp.gpu
  view.mode=d?'3d':'map'
  if(d)view.zoom=Math.max(view.zoom,threeMin())
  control('map').classList.toggle('on',!d);control('3d').classList.toggle('on',d)
  $('previewKeys').textContent=d?'左键旋转 · 右键平移 · 滚轮缩放 · Esc 返回':'拖动平移 · 滚轮缩放 · Esc 返回'
  vp.invalidate()
 }
 function fit(b:Bounds){
  view.x=(b.minX+b.maxX+1)/2;view.z=(b.minZ+b.maxZ+1)/2;view.y=(b.minY+b.maxY)/2
  const width=b.maxX-b.minX+1,depth=b.maxZ-b.minZ+1,height=b.maxY-b.minY+1
  view.angle=.42;view.pitch=.71
  const c=Math.cos(view.angle),s=Math.sin(view.angle)
  const imageWidth=c*width+s*depth
  const imageHeight=Math.sin(view.pitch)*(s*width+c*depth)+Math.cos(view.pitch)*height
  const k=Math.min((vp.W-144)/(imageWidth+5),(vp.H-210)/(imageHeight+5))
  const use3D=!!vp.gpu&&k>=threeMin()
  view.zoom=use3D?Math.min(54,k):limit(Math.min(vp.W/(width+12),(vp.H-145)/(depth+12)),1.5,45)
  mode(use3D?'3d':'map')
  slice.min=String(b.minY);slice.max=String(b.maxY);slice.value=slice.max
  slice.parentElement!.hidden=b.minY===b.maxY
  if(options.cut!==undefined){
   const y=limit(options.cut,b.minY,b.maxY)
   slice.value=String(y)
   view.y=y-2
   view.pitch=1.06
   if(use3D)view.zoom=limit(Math.min((vp.W-148)/(imageWidth+4),(vp.H-205)/(s*width+c*depth+8)),threeMin(),52)
   setCut(y)
  }else setCut(null)
 }
 function setCut(y:number|null){
  $('previewHeight').textContent=y===null?'全部高度':'Y ≤ '+y
  if(view.cut===y)return
  view.cut=y
  vp.update(prior?p:draft,true)
 }
 function compare(){
  control('before').innerHTML=icon(prior?'EyeOff':'Eye')+(prior?(options.building?'返回草稿':'返回提案'):'查看原设计')
  control('before').classList.toggle('on',prior)
  $('previewState').textContent=prior?'原设计':'预览中 · 未应用'
  vp.update(prior?p:draft)
 }
 function restore(){
  if(!showing)return
  showing=false;documentView=undefined
  modal.removeEventListener('cancel',cancel)
  modal.removeEventListener('close',restore)
  modal.removeEventListener('keydown',key)
  shell.remove();document.body.classList.remove('preview-mode')
  vp.onProgress=initial.progress
  vp.overlay=initial.overlay
  if(vp.world===initial.world&&vp.view===view){
   vp.view=initial.view
   vp.original=initial.original
   vp.resize()
   vp.update(p,initial.original||initial.view.cut!==view.cut)
  }
  if(modal.open)$('viewProposal')?.focus({preventScroll:true})
 }
 function cancel(e:Event){e.preventDefault();restore()}
 function key(e:KeyboardEvent){
  if(e.key==='Escape'){e.stopPropagation();cancel(e)}
  else if(e.key==='1'||e.key==='2'){e.preventDefault();mode(e.key==='1'?'map':'3d')}
  else if(e.key.toLowerCase()==='q'&&!e.repeat){prior=!prior;compare()}
 }
 modal.addEventListener('cancel',cancel)
 modal.addEventListener('close',restore)
 modal.addEventListener('keydown',key)
 const focus=()=>fit(footprints[Number(target.value)]||extent)
 try{
  vp.resize()
  vp.update(draft,initial.original||initial.view.cut!==null)
  focus();compare()
  target.onchange=focus
  control('fit').onclick=focus
  control('return').onclick=restore
  control('map').onclick=()=>mode('map')
  control('3d').disabled=!vp.gpu
  control('3d').onclick=()=>mode('3d')
  control('before').onclick=()=>{prior=!prior;compare()}
  slice.oninput=()=>setCut(slice.value===slice.max?null:slice.valueAsNumber)
  control('return').focus()
 }catch(e){restore();throw e}
 let drag:{x:number,y:number,id:number,turn:boolean,base:typeof view}|undefined
 shell.oncontextmenu=e=>e.preventDefault()
 shell.onpointerdown=e=>{
  if(e.target!==shell)return
  shell.setPointerCapture(e.pointerId)
  drag={x:e.clientX,y:e.clientY,id:e.pointerId,turn:view.mode==='3d'&&e.button===0,base:{...view}}
 }
 shell.onpointermove=e=>{
  if(!drag||drag.id!==e.pointerId)return
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y,b=drag.base
  if(drag.turn){view.angle=b.angle-dx*.007;view.pitch=limit(b.pitch+dy*.006,.22,1.52)}
  else{
   const angle=b.mode==='map'?0:b.angle,s=b.mode==='map'?1:Math.sin(b.pitch)
   view.x=b.x-(Math.cos(angle)*dx+Math.sin(angle)*dy/s)/b.zoom
   view.z=b.z-(-Math.sin(angle)*dx+Math.cos(angle)*dy/s)/b.zoom
  }
  vp.invalidate()
 }
 shell.onpointerup=shell.onpointercancel=()=>{drag=undefined}
 shell.onwheel=e=>{
  if(e.target!==shell)return
  e.preventDefault()
  const a=vp.unproject(e.clientX,e.clientY)
  const old=view.zoom
  view.zoom=limit(view.zoom*Math.exp(-limit(e.deltaY,-200,200)*.0018),view.mode==='map'?1.5:threeMin(),90)
  const factor=1-old/view.zoom
  view.x+=(a.x-view.x)*factor;view.z+=(a.z-view.z)*factor
  vp.invalidate()
 }
}
