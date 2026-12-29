import {$,escapeHtml as esc} from '../api'
import {center,touches,type Bounds,type Item,type Project} from '../model'
import {icon} from '../ui'
import type {planningMap} from './map'

export const preserveFields=`<div class="planGroup">
 <div class="planRow"><b>保留与禁建</b><button type="button" id="drawBlock">${icon('SquareDashed')}框选禁建范围</button></div>
 <p id="planBlockedHint"></p>
 <div id="planRegions"></div>
 <div class="planRow"><select id="planKeepObject" aria-label="另选保留对象"></select>
 <button type="button" id="planKeepAdd" class="bordered" title="保留所选对象">${icon('Plus')}</button></div>
 <div id="planKept"></div>
 <p>已有建筑及入口、保护区、锁定和隐藏对象自动保留。额外保留道路可阻止接入，保留地形可禁止其范围内建设。</p>
</div>`
const range=(b:Bounds)=>'X '+b.minX+'…'+b.maxX+'　Z '+b.minZ+'…'+b.maxZ
const row=(i:number,title:string,action:string)=>
 '<div class="planRow"><button type="button" data-find="'+i+'" title="'+esc(title)+'">'+icon('LocateFixed')+'<span>'+esc(title)+'</span></button>'+
 '<button type="button" class="tiny" data-remove="'+i+'" title="'+action+'">'+icon('X')+'</button></div>'

export function preservation(project:Project,map:ReturnType<typeof planningMap>,invalidate:()=>void){
 const draw=$<HTMLButtonElement>('drawBlock'),add=$<HTMLButtonElement>('planKeepAdd')
 const select=$<HTMLSelectElement>('planKeepObject')
 const areas:Bounds[]=[],kept:Item[]=[]
 let drawing=false,items:Item[]=[],description=''
 let boundary:((box:Bounds)=>void)|undefined
 const court=$<HTMLButtonElement>('drawEstate')
 function display(){
  map.blockMode(drawing||!!boundary,boundary?'#66d6ac':'')
  court.classList.toggle('on',!!boundary)
  court.textContent=boundary?'取消框选':'框选院界'
  $('estateDrawing').textContent=boundary?'请在俯视图上拖出院界，偏移将重置到所选边的中点。':'可在俯视图点选普通道路，或框选矩形院界。'
  draw.classList.toggle('on',drawing)
  draw.innerHTML=icon(drawing?'X':'SquareDashed')+(drawing?'结束框选':'框选禁建范围')
  draw.disabled=areas.length>=64
  $('planBlockedHint').textContent=drawing?'在图上拖动，禁建高度随本次框选的 Y 范围。':description
  $('planRegions').innerHTML=areas.map((b,i)=>row(i,(i+1)+' · '+range(b),'移除禁建范围')).join('')
  $('planKept').innerHTML=kept.map((o,i)=>row(i,o.name,'取消额外保留')).join('')
  const ids=new Set(kept.map(o=>o.id))
  select.innerHTML='<option value="">另选保留对象…</option>'+items.filter(o=>!ids.has(o.id))
   .map(o=>'<option value="'+esc(o.id)+'">'+esc(o.name)+(o.locked?' · 已锁定':'')+'</option>').join('')
  select.disabled=select.options.length===1||kept.length>=512
  add.disabled=true
 }
 select.onchange=()=>{add.disabled=!select.value}
 add.onclick=()=>{
  const o=items.find(o=>o.id===select.value)
  if(o){kept.push(o);invalidate();display()}
 }
 draw.onclick=()=>{boundary=undefined;drawing=!drawing;if(drawing)invalidate();display()}
 $('planRegions').onclick=e=>{
  const b=(e.target as Element).closest('button')
  if(!b)return
  if(b.dataset.find)map.locate(center(areas[Number(b.dataset.find)]))
  else if(b.dataset.remove){areas.splice(Number(b.dataset.remove),1);invalidate();map.noBuild(areas);display()}
 }
 $('planKept').onclick=e=>{
  const b=(e.target as Element).closest('button')
  if(!b)return
  if(b.dataset.find){
   const o=kept[Number(b.dataset.find)]
   map.locate(o.kind==='road'?o.points[0]:o)
  }else if(b.dataset.remove){kept.splice(Number(b.dataset.remove),1);invalidate();display()}
 }
 return {
  drawBoundary(apply:(b:Bounds)=>void){
   drawing=false
   boundary=boundary?undefined:apply
   invalidate();display()
  },
  cancelBoundary(){
   if(boundary){boundary=undefined;display()}
  },
  write(boxes:Bounds[],ids:string[]){
   boundary=undefined
   areas.splice(0,areas.length,...boxes)
   const selected=new Set(ids)
   kept.splice(0,kept.length,...project.objects.filter(o=>selected.has(o.id)))
   map.noBuild(areas)
   display()
  },
  refresh(area:Bounds,local:Item[]){
   // Authors can also keep a locked building by ID, so its protection
   // survives an intentional unlock before the next survey.
   items=local.filter(o=>(!o.locked||o.kind==='building')&&!(o.kind==='prefab'&&o.binding))
   const zones=project.zones.filter(z=>touches(z,area)).length,locked=local.filter(o=>o.locked).length
   description=zones+' 处保护区 · '+locked+' 个可见锁定对象'
   drawing=false;boundary=undefined;display()
  },
  block(b:Bounds){
   if(boundary){
    boundary(b);boundary=undefined
    invalidate();display()
    return
   }
   if(!drawing||areas.length>=64)return
   drawing=false;areas.push(b)
   invalidate();map.noBuild(areas);display()
  },
  read(){
   if(boundary)throw Error('请在图上框选院界，或点击「取消框选」')
   if(drawing)throw Error('请先在图上框选禁建范围，或点击「结束框选」')
   return {noBuild:areas,keepIds:kept.map(o=>o.id)}
  }
 }
}
