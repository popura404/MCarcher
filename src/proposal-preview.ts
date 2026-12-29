import type {Viewport} from './viewport'
import {bounds,limit,type Bounds,type Item,type Point,type Project,type View} from './model'
import {changedItems,groupBounds,itemsBounds} from './assembly'
import {escapeHtml as esc,$} from './api'
import {icon,modal} from './ui'

const button=(key:string,glyph:string,text:string,cls='')=>'<button type="button" data-preview="'+key+'" class="'+cls+'">'+icon(glyph)+text+'</button>'
let showing=false,documentView:View|undefined
export const isPreviewing=()=>showing
export const savedView=(vp:Viewport)=>documentView??vp.view

// Terrain keeps the full permitted Y interval for painting and biomes. Use
// real column tops for framing, otherwise the camera aims at empty sky.
function cityHeight(items:Item[],ground:number){
 let low=ground,high=ground
 for(const o of items){
  if(o.kind==='terrain'&&o.nature){
   for(const {columns:a} of o.nature.chunks)for(let i=0;i<256;i++){
    if(a[i]===a[i+1])continue
    const y=a[a[i]+2]
    if(y<-2048)continue
    low=Math.min(low,y);high=Math.max(high,y)
   }
  }else{
   const b=bounds(o)
   low=Math.min(low,b.minY);high=Math.max(high,b.maxY)
  }
 }
 return {low,high}
}

/** Reuse the editor's streamed tiles and local models. The real project,
 * document history and selected design IDs never become preview state. */
export function previewProposal(vp:Viewport,p:Project,objects:Item[],options:{cityStage?:string;network?:boolean;nature?:boolean|'river';frame?:Bounds;independent?:Project;building?:boolean;district?:boolean;style?:boolean;cut?:number;locate?:Point;site?:Bounds;previous?:Item[]}={}){
 if(showing||!modal.open||vp.project!==p)throw Error('工程已变化，请重新复核')
 const changed=changedItems(p.objects,objects)
 const removed=options.network?p.objects.filter(r=>r.kind==='road'&&!objects.some(o=>o.id===r.id)):[]
 const changes=[...changed.filter(o=>o.kind!=='prefab'||!o.binding),...removed]
 if(!changes.length&&!(options.cityStage&&options.site))throw Error('请先勾选一项改动')
 const footprints=changes.map(o=>o.kind==='building'&&o.assembly?groupBounds(objects,o):bounds(o))
 const extent=changes.length?itemsBounds([...changed,...removed]):options.site!
 const site=options.site
 const panorama=!!site&&!vp.world&&(site.maxX-site.minX>=300||site.maxZ-site.minZ>=240)
 const frame=options.frame??(panorama?{...site,minY:extent.minY,maxY:extent.maxY}:extent)
 const initial={view:vp.view,original:vp.original,overlay:vp.overlay,progress:vp.onProgress,world:vp.world}
 const draft:Project=options.independent??{...p,objects}
 const models=vp.decorations.enabled
 function display(project:Project,full=false){
  const target=options.independent&&project===draft?undefined:initial.world
  if(vp.world!==target){
   vp.setProject(project,target)
   if(models&&!vp.decorations.enabled)vp.setDecorations(true)
  }else vp.update(project,full)
 }
 const previous=options.previous?{...p,objects:options.previous}:undefined
 const shell=document.createElement('section')
 const targets=changes.map((o,i)=>'<option value="'+i+'">'+(i+1)+' · '+esc(o.name.slice(0,40))+'</option>').join('')
 shell.id='mapPreview'
 const title=options.cityStage?'联合规划 · '+esc(options.cityStage):options.network?'多级道路预览':options.nature==='river'?'河道预览':options.nature?'自然环境预览':options.style?'风格预览':options.district?'街区预览':options.building?'建筑预览':'提案预览'
 shell.innerHTML='<div class="previewBar"><b>'+title+'</b><select id="previewTarget" aria-label="查看提案中的对象"><option value="-1">'+(changes.length?(options.cityStage?'复核主体 · ':'全部改动 · ')+changes.length+' 项':'原场地')+'</option>'+targets+'</select>'+
  button('fit','Focus','聚焦')+'<i class="sep"></i>'+button('map','Map','俯视')+button('3d','Box','三维')+
  '<i class="sep"></i>'+(previous?button('previous','History','上一方案'):'')+button('before','Eye','查看原设计')+button('return','ChevronRight',options.building?'返回设计':'返回复核','primary')+'</div>'+
  '<div class="previewNote"><b id="previewState"></b><span id="previewKeys"></span><span id="previewLoading"></span></div>'+
  '<label class="previewSlice"><span id="previewHeight">全部高度</span><input id="previewCut" aria-label="预览剖切高度" type="range" step="1"></label>'
 showing=true;documentView=initial.view
 document.body.classList.add('preview-mode')
 modal.append(shell)
 const control=(key:string)=>shell.querySelector<HTMLButtonElement>('[data-preview="'+key+'"]')!
 const target=$<HTMLSelectElement>('previewTarget'),slice=$<HTMLInputElement>('previewCut')
 const view=vp.view={...initial.view,angle:.42,pitch:.71,cut:null as number|null}
 let prior=false,comparePrior=false
 const displayed=()=>prior?p:comparePrior&&previous?previous:draft
 vp.original=false
 const point=options.locate
 vp.overlay=g=>{
  if(!point)return
  const {x,y,z}=point
  const at=vp.screen(x+.5,y+1,z+.5)
  g.save()
  g.beginPath();g.arc(at.x,at.y,Math.max(10,view.zoom*.7),0,2*Math.PI)
  g.strokeStyle='#10161b';g.lineWidth=5;g.stroke()
  g.strokeStyle='#ffbd5d';g.lineWidth=2.5;g.stroke()
  g.restore()
 }
 vp.onProgress=()=>{
  initial.progress()
  const n=vp.queue.length+vp.pending.size
  $('previewLoading').textContent=n?'加载 '+n+' 个区块':vp.modelsWorking?'加载模型':''
 }
 // A flat district can safely use the existing wider tile window. Keep the
 // narrower streaming range for linked saves and individual proposals.
 const threeMin=()=>panorama?Math.max(1.6,vp.W/800):options.district&&!vp.world?Math.max(3,vp.W/448):Math.max(4,vp.W/290)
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
  const wide=panorama&&b===frame
  view.angle=wide ? .085 : .42
  view.pitch=wide ? .84 : .71
  const c=Math.cos(view.angle),s=Math.sin(view.angle)
  const imageWidth=c*width+s*depth
  let rise=height
  if(wide&&options.cityStage){
   const {low,high}=cityHeight(changed,p.ground)
   view.y=(low+high+1)/2
   rise=high-low+1
   // Fit both banks and the southernmost plots between review controls.
   while(view.pitch>.42&&
    (Math.sin(view.pitch)*(s*width+c*depth)+Math.cos(view.pitch)*rise+5)*threeMin()>vp.H-150)
    view.pitch-=.025
  }
  const imageHeight=Math.sin(view.pitch)*(s*width+c*depth)+Math.cos(view.pitch)*rise
  const k=Math.min((vp.W-144)/(imageWidth+5),(vp.H-(wide?150:210))/(imageHeight+5))
  const use3D=!!vp.gpu&&k>=threeMin()
  view.zoom=use3D?Math.min(54,k):limit(Math.min(vp.W/(width+12),(vp.H-145)/(depth+12)),1.5,45)
  mode(use3D?'3d':'map')
  slice.min=String(options.nature?extent.minY:b.minY);slice.max=String(options.nature?extent.maxY:b.maxY);slice.value=slice.max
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
  display(displayed(),true)
 }
 function compare(){
  control('before').innerHTML=icon(prior?'EyeOff':'Eye')+(prior?(options.style?'试用风格':options.building?'返回草稿':'返回提案'):'查看原设计')
  control('before').classList.toggle('on',prior)
  if(previous){
   control('previous').classList.toggle('on',comparePrior&&!prior)
   control('previous').innerHTML=icon('History')+(comparePrior&&!prior?'返回新方案':'上一方案')
  }
  $('previewState').textContent=(prior?'原设计':comparePrior?'上一方案 · 未应用':'预览中 · 未应用')+(point?'　定位 '+[point.x,point.y,point.z].join(', '):'')
  display(displayed())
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
  if((vp.world===initial.world||options.independent&&!vp.world)&&vp.view===view){
   vp.view=initial.view
   vp.original=initial.original
   vp.resize()
   display(p,initial.original||initial.view.cut!==view.cut)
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
 const focus=()=>fit(footprints[Number(target.value)]||frame)
 try{
  vp.resize()
  display(draft,initial.original||initial.view.cut!==null)
  focus();compare()
  if(point){
   const {x,y,z}=point
   fit({minX:x-9,minY:y-5,minZ:z-9,maxX:x+9,maxY:y+5,maxZ:z+9})
   mode('map');slice.value=String(y);setCut(y)
  }
  target.onchange=focus
  control('fit').onclick=focus
  control('return').onclick=restore
  control('map').onclick=()=>mode('map')
  control('3d').disabled=!vp.gpu
  control('3d').onclick=()=>mode('3d')
  control('before').onclick=()=>{prior=!prior;compare()}
  if(previous)control('previous').onclick=()=>{comparePrior=prior||!comparePrior;prior=false;compare()}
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
