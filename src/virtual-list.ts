import { $ } from './api'
type Row=string|(()=>string)
const panel=$('layers')
const size=39
let active=false,painted=-1,rows:Row[]=[]
const filter=$<HTMLInputElement>('layerFilter')
/** Keep large projects searchable without mounting thousands of inputs and icons. */
export function listFilter(enabled:boolean,onFilter:()=>void){
 active=false;rows=[];painted=-1
 filter.hidden=!enabled
 if(!enabled){filter.value='';return ''}
 filter.oninput=()=>{panel.scrollTop=0;onFilter()}
 return filter.value.trim().toLowerCase()
}
export function renderList(list:Row[],selected=-1){
 const top=panel.scrollTop
 if(list.length<100){
  panel.innerHTML=list.map(r=>typeof r==='function'?r():r).join('')||'<div class="group sub">没有匹配的对象</div>'
  panel.scrollTop=top
  if(selected>=0){
   const hit=panel.querySelector<HTMLElement>('.active')
   if(hit&&(hit.offsetTop<top||hit.offsetTop+size>top+panel.clientHeight))hit.scrollIntoView({block:'nearest'})
  }
  return
 }
 active=true;rows=list
 panel.innerHTML='<div id="vlist" style="position:relative;height:'+rows.length*size+'px"></div>'
 panel.scrollTop=selected>=0&&(selected*size<top||(selected+1)*size>top+panel.clientHeight)?selected*size-panel.clientHeight/2:top
 draw()
}
function draw(){
 if(!active)return
 const start=Math.max(0,Math.floor(panel.scrollTop/size)-5),height=Math.ceil(panel.clientHeight/size)+11
 if(painted===start)return
 painted=start
 const html=rows.slice(start,start+height).map(r=>'<div style="height:'+size+'px;overflow:hidden">'+(typeof r==='function'?r():r)+'</div>').join('')
 $('vlist').innerHTML='<div style="position:absolute;top:'+(start*size)+'px;left:0;right:0">'+html+'</div>'
}
panel.addEventListener('scroll',draw,{passive:true})
new ResizeObserver(()=>{painted=-1;draw()}).observe(panel)
