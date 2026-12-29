import {escapeHtml as esc} from '../api'
import {buildingRegions} from '../../engine/index.ts'
import {bounds,center,hit,limit,span,touches,type Bounds,type Item,type Point,type Road} from '../model'
import type {XZ} from '../city/types'
import {nearestJoin} from '../network'
import {cityImage,cityItems,reading} from './city-map'
import {get,icon} from '../ui'
import type {Viewport} from '../viewport'
import type {Connection,DistrictCandidate} from '../urban/types'
import {boxSize as size,defaultLayers,entranceLayer,exclusionBox,groundColumns,junctions,lotLayer,stages,terrainMask,type Stage} from './diagram'

export const pinName=(i:number)=>String.fromCharCode(65+i)
export const mapControls=`
 <svg id="planningMap" role="img" aria-label="街区俯视图，拖动接点可调整接路位置">
  <defs>
   <pattern id="planGrid" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M 0 16 V 0 H 16" fill="none" stroke="#384859" stroke-width="1" vector-effect="non-scaling-stroke"/></pattern>
   <pattern id="planKeep" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M -1 1 L 1 -1 M 0 5 L 5 0 M 4 6 L 6 4" stroke="#ff9987" stroke-width=".4" opacity=".62"/></pattern>
  </defs>
  <g data-layer="base"></g><g data-layer="proposal"></g><g data-layer="river"></g><g data-layer="pins"></g>
  <g data-layer="revision" pointer-events="none"></g>
  <g data-layer="guides" pointer-events="none"></g>
 </svg>
 <div class="planZoom">
  <button type="button" data-zoom="in" title="放大">${icon('Plus')}</button>
  <button type="button" data-zoom="out" title="缩小">${icon('Minus')}</button>
  <button type="button" data-zoom="fit" title="适应选区">${icon('Focus')}</button>
 </div>
 <div class="planScale" aria-hidden="true"></div><div class="planNorth" aria-hidden="true">北</div>
`
function roadLine(o:Road,role:'main'|'branch'|'old'){
 const points=o.points.map(p=>(p.x+.5)+','+(p.z+.5)).join(' ')
 const path='<polyline points="'+points+'"'
 const stroke=(width:number,color:string)=>path+' stroke-width="'+width+'" stroke="'+color+'"/>'
 return '<g fill="none" stroke-linejoin="round" stroke-linecap="round" data-road="'+esc(o.id)+'" data-role="'+role+'">'+
  '<title>'+esc(o.name)+'</title>'+stroke(o.width+o.sidewalk*2,role==='old'?'#56677a':role==='main'?'#4bafa7':'#6892c7')+
  stroke(o.width,role==='old'?'#344354':role==='main'?'#1b615e':'#345d96')+
  (o.markings?path+' stroke-dasharray="3 3" stroke="'+(role==='old'?'#8298ab':'#ffdc8e')+'" stroke-width=".75"/>':'')+'</g>'
}
interface Actions {
 pickRoad(id:string):void
 move(i:number,p:Connection):void
 pick(id:string):void
 moveRiver(i:number,p:XZ):void
 block(b:Bounds):void
}
interface Adjustments {area?:Bounds,locks:Bounds[],lotIds:Set<string>,removed:Set<string>}
const outline=(b:Bounds,color:string,solid=false)=>
 '<rect '+size(b)+' fill="'+color+'" fill-opacity=".06" stroke="'+color+'" stroke-width="2" '+
 (solid?'':'stroke-dasharray="6 4" ')+'vector-effect="non-scaling-stroke"/>'
export function planningMap(host:HTMLElement,vp:Viewport,actions:Actions){
 const svg=host.querySelector<SVGSVGElement>('#planningMap')!
 const [base,proposal,river,pins,revision,guides]=svg.querySelectorAll<SVGGElement>('[data-layer]')
 const scaleBar=host.querySelector<HTMLElement>('.planScale')!
 let area:Bounds,points:Connection[]=[],local:Item[]=[]
 let line:XZ[]=[]
 const layers=()=>({surface:get('surface').value,roads:get('layer.roads').checked,lots:get('layer.lots').checked,
  buildings:get('layer.buildings').checked,trees:get('layer.trees').checked})
 const legend=host.querySelector<HTMLElement>('#cityLayers')!,readingText=host.querySelector<HTMLElement>('#mapReading')!
 const diagram={...defaultLayers}
 legend.oninput=()=>paint()
 let exclusions:Bounds[]=[],drawing=false,mask=''
 let adjustment:Adjustments|undefined,drawColor=''
 let candidate:DistrictCandidate|undefined,stage:Stage='roads',selected=''
 let w=0,h=0,x=0,z=0,k=1,min=1
 const X=(client:number)=>x+(client-svg.getBoundingClientRect().left-w/2)/k
 const Z=(client:number)=>z+(client-svg.getBoundingClientRect().top-h/2)/k
 function view(){
  svg.setAttribute('viewBox',[x-w/2/k,z-h/2/k,w/k,h/k].join(' '))
 }
 function label(b:Bounds,name:string){
  const {x,z}=center(b)
  const n=Math.floor(((b.maxX-b.minX+1)*k-4)/12)
  if(n<2||(b.maxZ-b.minZ+1)*k<15)return ''
  const text=Array.from(name)
  return '<text x="'+x+'" y="'+z+'" text-anchor="middle" dominant-baseline="middle" font-size="'+12/k+'" stroke="#101823" paint-order="stroke" stroke-width="'+3/k+'">'+esc(text.length<=n?name:text.slice(0,n-1).join('')+'…')+'</text>'
 }
 function drawPins(){
  river.innerHTML=!line.length||candidate&&stage!=='land'&&stage!=='banks'?'':'<polyline stroke="#b1e9ff" stroke-dasharray="5 3" vector-effect="non-scaling-stroke" fill="none" points="'+
   line.map(p=>(p.x+.5)+','+(p.z+.5)).join(' ')+'"/>'+line.map((p,i)=>
    '<g transform="translate('+(p.x+.5)+' '+(p.z+.5)+') scale('+1/k+')" data-handle="'+i+'"><title>河道 '+(i+1)+' · '+p.x+', '+p.z+
    '</title><circle r="6" stroke="#cbf0ff" stroke-width="2" fill="#28669b"/>'+
    (i===0||i===line.length-1?'<text y="-11" text-anchor="middle" fill="#d9f1ff" stroke="#172d41" stroke-width="3" paint-order="stroke" font-size="12">'+(i?'出水':'入水')+'</text>':'')+'</g>').join('')
  pins.innerHTML=points.map((p,i)=>'<g transform="translate('+(p.x+.5)+' '+(p.z+.5)+') scale('+1/k+')" data-pin="'+i+'"><title>接点 '+pinName(i)+'　'+[p.x,p.y,p.z].join(', ')+'</title>'+
    '<circle r="11" fill="#1c3152" stroke="#b7d7ff" stroke-width="2"/><text y=".4" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="13" font-weight="600">'+pinName(i)+'</text></g>').join('')
 }
 function widthLabel(){
  const w=(candidate?.street??candidate?.landscape)?.width
  if(!diagram.widths||!w||!candidate)return ''
  const id=candidate.spec.street?.roadId??candidate.spec.landscape?.targetId
  const road=local.find(o=>o.id===id)
  if(road?.kind!=='road')return ''
  // Label the audited segment nearest to the selection centre. Left and
  // right follow the road's point order, even on a reversed street.
  const target=center(area)
  let x=target.x,z=target.z,distance=Infinity
  for(let i=1;i<road.points.length;i++){
   const a=road.points[i-1],b=road.points[i],dx=b.x-a.x,dz=b.z-a.z
   const t=limit(((target.x-a.x)*dx+(target.z-a.z)*dz)/(dx*dx+dz*dz||1),0,1)
   const u=a.x+t*dx,v=a.z+t*dz,d=Math.hypot(u-target.x,v-target.z)
   if(d<distance){distance=d;x=u;z=v}
  }
  const text=w.complete?w.sides.map(s=>(s.side==='left'?'左 ':'右 ')+s.minimum+' 格').join('  ·  '):'净宽未确认'
  return '<text data-clear-width="" x="'+(x+.5)+'" y="'+(z+.5)+'" pointer-events="none" text-anchor="middle" dominant-baseline="central" '+
   'paint-order="stroke" stroke="#11263b" stroke-linejoin="round" stroke-width="'+4/k+'" fill="'+(w.passed?'#bcffdd':'#ffb890')+
   '" font-size="'+13/k+'">步行净宽  '+text+'</text>'
 }
 function drawProposal(){
  const view=layers(),city=candidate?.city,at=stages.indexOf(stage)
  const roads=!city||at>=3&&view.roads
  const lots=city&&(!view.buildings||at===4)?'lots':stage
  let conflicts=''
  if(candidate?.spec.estate&&diagram.conflicts)for(const {point:p} of candidate.issues.filter(i=>i.level==='error'&&i.point).slice(0,32))if(p){
   conflicts+='<circle data-conflict="" pointer-events="none" cx="'+(p.x+.5)+'" cy="'+(p.z+.5)+'" r="'+
    Math.max(1.5,9/k)+'" fill="#e03624" fill-opacity=".65" stroke="white" stroke-width="2" vector-effect="non-scaling-stroke"/>'
  }
  proposal.innerHTML=candidate?(roads?candidate.network.roads.map(s=>roadLine(s.road,s.role)).join('')+junctions(candidate,k):'')+
   (!city||at>=4&&(lots==='lots'?view.lots:view.buildings)?lotLayer(candidate,lots,k,selected,!city||view.lots,diagram):'')+widthLabel()+conflicts:''
  drawChanges()
 }
 function drawChanges(){
  const c=candidate,a=adjustment
  revision.replaceChildren()
  if(!c)return
  for(const o of proposal.querySelectorAll<SVGGElement>('[data-road]'))o.classList.toggle('removeRoad',!!a?.removed.has(o.dataset.road!))
  const locked=a?.lotIds??new Set(c.lockLotIds)
  const boxes=a?.locks??c.lockAreas??[]
  const affected=new Set(c.diff?.affected)
  revision.innerHTML=(a?.area?'<g data-adjust="area">'+outline(a.area,'#94c8ff')+'</g>':'')+
   boxes.map(b=>'<g data-adjust="lock">'+outline(b,'#f8cf6a')+'</g>').join('')+
   c.lots.map(l=>{
    if(l.buildingId&&affected.has(c.ids[l.buildingId]))return outline(l.bounds,'#ff806f',true)
    return locked.has(l.id)?'<g data-locked="'+esc(l.id)+'">'+outline(l.bounds,'#f8cf6a',true)+'</g>':''
   }).join('')
 }
 function paint(){
  view()
  let lines='',solids='',zones=''
  const reviewed=candidate?.spec.revisit
  const saved=reviewed&&candidate?.spec.estate&&!candidate.estate?
   vp.project.estates?.find(r=>r.groups[0][0]===reviewed):undefined
  const records=saved?[saved]:candidate?.spec.street||candidate?.spec.landscape?vp.project.estates??[]:[]
  const homes=new Set(records.flatMap(r=>r.groups.flat()))
  const paths=new Set(records.flatMap(r=>r.pathIds)),walls=new Set(records.flatMap(r=>r.wallIds))
  const zone=candidate?.spec.landscape
  if(zone?.kind==='park'&&!local.some(o=>o.id===zone.targetId)){
   const road=vp.project.objects.find(o=>o.id===zone.targetId)
   if(road?.kind==='road'&&!road.hidden)lines+=roadLine(road,'main')
  }
  const planting=candidate?.street??candidate?.landscape
  const hidden=candidate&&planting?new Set([...candidate.items.map(o=>o.id),...planting.removed]):
   reviewed&&!saved?new Set(candidate?.spec.estate?[...candidate.items.map(o=>o.id),...candidate.estate?.plants?.removed??[]]:
   vp.project.cityPlans?.find(r=>r.links[0].id===reviewed)?.links.map(l=>l.id)):undefined
  for(const o of local){
   if(hidden?.has(o.id))continue
   if(o.kind==='road'){
    if(zone?.kind!=='median'||o.id!==zone.targetId||!mask)
     lines+=roadLine(o,zone?.targetId===o.id?'main':'old')
    continue
   }
   if(o.kind==='terrain')continue
   if(o.kind==='prefab'&&(paths.has(o.id)||walls.has(o.id))){
    const path=paths.has(o.id)
    if(!saved||(path?diagram.walks:diagram.walls))solids+='<path data-saved-strip="" '+(path?'data-walk=""':'data-wall=""')+
     ' fill="'+(path?'#97aaa8':'#c68d72')+'" d="'+groundColumns(o)+'"/>'
    continue
   }
   const home=o.kind==='building'&&homes.has(o.id)?o:undefined
   const b=home?buildingRegions(home)[0]:bounds(o)
   solids+='<g fill="#bdccdd"><title>'+esc(o.name)+'</title><rect '+size(b)+' fill="#435269" stroke="#95a9c3" vector-effect="non-scaling-stroke"/>'+
    (home?entranceLayer(home,diagram):'')+((b.maxX-b.minX)*k>=36?label(b,o.name):'')+'</g>'
  }
  const boxes=[...vp.project.zones,...exclusions.map((b,i)=>({...b,id:'block-'+i,name:'禁建 '+(i+1)}))]
  for(const b of boxes)if(touches(b,area)){
   zones+=exclusionBox(b,b.name,b.id)+'<g fill="#ffbaaf">'+label(b,b.name)+'</g>'
  }
  const surface=candidate?.city?cityImage(candidate,stage,layers()):mask
  base.innerHTML='<rect '+size(area)+' fill="#202e3a"/>'+surface+'<rect '+size(area)+' fill="url(#planGrid)" stroke="#7e9fbb" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>'+lines+solids+zones
  drawProposal();drawPins()
  const blocks=2**Math.ceil(Math.log2(48/k))
  scaleBar.style.width=blocks*k+'px'
  scaleBar.textContent=blocks+' 格'
 }
 function fit(){
  guides.replaceChildren()
  w=svg.clientWidth;h=svg.clientHeight
  if(!area||!w||!h)return
  x=(area.minX+area.maxX+1)/2;z=(area.minZ+area.maxZ+1)/2
  k=min=Math.max(.000001,Math.min(16,(w-72)/(area.maxX-area.minX+1),(h-46)/(area.maxZ-area.minZ+1)))
  paint()
 }
 function zoom(factor:number,cx=x,cz=z){
  const next=limit(k*factor,min*.75,32)
  x+=(cx-x)*(1-k/next);z+=(cz-z)*(1-k/next);k=next;paint()
 }
 for(const button of host.querySelectorAll<HTMLButtonElement>('[data-zoom]'))button.onclick=()=>{
  const mode=button.dataset.zoom
  if(mode==='fit')fit()
  else zoom(mode==='in'?1.5:1/1.5)
 }
 let drag:{id:number,i:number,x:number,z:number,u:number,v:number,object?:string,road?:string,start?:Point,handle?:number}|undefined
 const worldPoint=(e:PointerEvent,y:number)=>({
  x:limit(Math.floor(X(e.clientX)),area.minX,area.maxX),y,z:limit(Math.floor(Z(e.clientY)),area.minZ,area.maxZ)
 })
 svg.onwheel=e=>{e.preventDefault();if(!drag)zoom(Math.exp(-limit(e.deltaY,-200,200)*.002),X(e.clientX),Z(e.clientY))}
 svg.onpointerdown=e=>{
  if(drag||e.button!==0)return
  const target=e.target as Element,pin=target.closest<SVGGElement>('[data-pin]')
  const key=target.closest<SVGGElement>('[data-road],[data-lot],[data-gate]')?.dataset
  const object=key?.gate??key?.lot??(key?.role!=='old'?key?.road:undefined)
  const node=target.closest<SVGGElement>('[data-handle]')
  const road=!candidate&&key?.role==='old'?key.road:undefined
  drag={handle:node?Number(node.dataset.handle):undefined,id:e.pointerId,i:adjustment?-1:Number(pin?.dataset.pin??-1),x,z,u:e.clientX,v:e.clientY,object,road,start:drawing?worldPoint(e,area.minY):undefined}
  guides.replaceChildren()
  svg.setPointerCapture(e.pointerId)
 }
 svg.onpointermove=e=>{
  if(!drag&&candidate?.city){
   const {x,z}=worldPoint(e,0)
   readingText.textContent=reading(candidate,x,z,stage==='site'||layers().surface==='original')
  }
  if(!drag||drag.id!==e.pointerId)return
  const {i}=drag
  if(drag.start){
   const b=span(drag.start,worldPoint(e,area.maxY))
   guides.innerHTML=drawColor?outline(b,drawColor):exclusionBox(b,'禁建')
   return
  }
  if(drag.handle!==undefined){actions.moveRiver(drag.handle,worldPoint(e,0));return}
  if(i<0){x=drag.x-(e.clientX-drag.u)/k;z=drag.z-(e.clientY-drag.v)/k;view();return}
  if(!points[i])return
  const a=limit(Math.floor(X(e.clientX)),area.minX,area.maxX),b=limit(Math.floor(Z(e.clientY)),area.minZ,area.maxZ)
  const y=limit(vp.at(a,b)??points[i].y,area.minY,area.maxY),q={x:a,y,z:b}
  const j=e.altKey?undefined:nearestJoin(local,q,limit(10/k,1,6))
  actions.move(i,j&&hit(area,j.point.x,j.point.z)&&j.point.y>=area.minY&&j.point.y<=area.maxY?{...j.point,roadId:j.road}:q)
 }
 svg.onpointerup=e=>{
  if(!drag||drag.id!==e.pointerId)return
  const {start,object,road,u,v}=drag
  drag=undefined
  if(start&&drawing)actions.block(span(start,worldPoint(e,area.maxY)))
  else if(road&&Math.hypot(e.clientX-u,e.clientY-v)<=4)actions.pickRoad(road)
  else if(object&&Math.hypot(e.clientX-u,e.clientY-v)<=4)actions.pick(object)
 }
 svg.onlostpointercapture=()=>{drag=undefined}
 const observer=new ResizeObserver(()=>{
  // Opening the layer bar must not move an inspected point out of view.
  if(area&&(candidate?.spec.estate||candidate?.street||candidate?.landscape)&&w===svg.clientWidth&&svg.clientHeight&&
   (k!==min||guides.childElementCount||x!==(area.minX+area.maxX+1)/2||z!==(area.minZ+area.maxZ+1)/2)){
   h=svg.clientHeight
   view()
  }else fit()
 })
 observer.observe(svg)
 return {
  dispose:()=>observer.disconnect(),
  layer(key:keyof typeof diagram,visible:boolean){
   diagram[key]=visible
   paint()
  },
  bounds(b:Bounds){
   area=b
   local=vp.index.query(b).filter(o=>!o.hidden)
   fit()
   return local
  },
  locate(p:Point){
   x=p.x+.5;z=p.z+.5;k=Math.max(6,k);paint()
   guides.innerHTML='<circle cx="'+x+'" cy="'+z+'" r="'+16/k+'" fill="none" stroke="#ffdc8e" stroke-width="2.5" vector-effect="non-scaling-stroke"/>'
  },
  handles(p:XZ[]){line=p;drawPins()},
  visible(c:DistrictCandidate){return cityItems(c,stage,layers())},
  pins(p:Connection[]){points=p;drawPins()},
  adjust(values?:Adjustments){adjustment=values;drawChanges()},
  blockMode(enabled:boolean,color=''){
   drawColor=color
   drawing=enabled;svg.classList.toggle('drawing',enabled);guides.replaceChildren()
  },
  noBuild(b:Bounds[]){exclusions=b;paint()},
  survey(data?:Uint8Array){
   if(!data&&!mask)return
   mask=data?terrainMask(area,data):'';paint()
  },
  show(c?:DistrictCandidate,step:Stage='roads',id=''){
   const update=!!c?.city||!!candidate?.city||!!c?.spec.estate||!!candidate?.spec.estate||!!c?.street||!!candidate?.street||!!c?.landscape||!!candidate?.landscape
   candidate=c;stage=step;selected=id
   legend.hidden=!c?.city
   if(update){
    const at=stages.indexOf(step)
    get('surface').disabled=at===0
    for(const [name,limit] of [['roads',3],['lots',4],['buildings',5],['trees',6]] as const)
     get('layer.'+name).disabled=at<limit
    readingText.textContent=at===0?'原地表 · 移动鼠标勘测':'移动鼠标查看水深与坡度'
    paint()
   }else drawProposal()
   guides.replaceChildren()
  }
 }
}
