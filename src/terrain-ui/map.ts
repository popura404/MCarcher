import {escapeHtml as esc,$} from '../api'
import {colorForBlock} from '../../world/colors.cjs'
import {biomeColor} from '../terrain/tint'
import {MISSING,type TerrainRaster} from '../terrain/inspect'
import type {inspectColumn} from '../terrain/sources'
import type {Bounds} from '../model'
import {icon} from '../ui'

export type Pair={x:number,z:number}
export type Column=ReturnType<typeof inspectColumn>
export type Mode='relief'|'height'|'contour'|'water'|'biome'|'diff'|'compare'|'original'
const modes={relief:'着色',height:'高程',contour:'等高线',water:'水深',biome:'群系',diff:'差异',compare:'并排',original:'原图'}
export const mapMarkup=`<div class="nt-toolbar" role="group" aria-label="地图显示方式">
 ${Object.entries(modes).map(([k,v])=>'<button type="button" data-layer="'+k+'">'+v+'</button>').join('')}
 <span></span><button type="button" id="ntProfile" title="在图上依次点击剖面起点与终点">${icon('PencilRuler')}剖面</button>
 <button type="button" id="ntFit" title="适应视图">${icon('Focus')}</button>
</div>
<div id="ntSheet"><canvas id="ntMap" aria-label="地表对照，滚轮缩放，右键拖动平移，点击吸取整列"></canvas></div>
<div class="nt-read"><span id="ntLegend"></span><output id="ntHover"></output></div>
<div id="ntTransect" hidden><canvas aria-label="地层剖面"></canvas><button id="ntHideSection" title="收起剖面">${icon('X')}</button></div>`
const short=(id:string)=>id?.replace(/^minecraft:/,'')||'未知'
const hex=(n:number)=>'#'+(n>>>0).toString(16).padStart(6,'0')
const yText=(v:number)=>v===MISSING?'无':v
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v))

export function tile(r:TerrainRaster,mode:Mode,before?:TerrainRaster){
 const {width:w,depth:h,heights:v}=r
 const el=document.createElement('canvas')
 el.width=w;el.height=h
 const g=el.getContext('2d')!,image=g.createImageData(w,h)
 let lo=Infinity,hi=-Infinity
 for(const y of v)if(y!==MISSING){lo=Math.min(lo,y);hi=Math.max(hi,y)}
 const interval=Math.max(1,Math.round((hi-lo)/14))
 const at=(i:number,y:number)=>v[i]===MISSING?y:v[i]
 const totals=[0,0,0,0,0,0]
 for(let i=0;i<v.length;i++){
  const x=i%w,z=Math.floor(i/w),y=v[i]
  const h0=y===MISSING?r.tops[i]:y
  const dx=at(x?i-1:i,h0)-at(x<w-1?i+1:i,h0),dz=at(z?i-w:i,h0)-at(z<h-1?i+w:i,h0)
  const t=clamp((h0-lo)/Math.max(1,hi-lo),0,1)
  let color=r.colors[i]||0x202832
  let shade=clamp(1-(dx*.07+dz*.12),.48,1.38)
  if(r.water[i])shade=1-.04*Math.min(8,r.water[i])
  if(mode==='biome'){
   color=biomeColor(r.biomePalette[r.biomes[i]])
   shade=(x&&r.biomes[i-1]!==r.biomes[i]||z&&r.biomes[i-w]!==r.biomes[i])?.48:1
  }else if(mode==='height'||mode==='contour'){
   const low=[40,76,104],mid=[111,165,122],high=[240,213,146],snow=[239,243,240]
   const [a,b,f]=t<.45?[low,mid,t/.45]:t<.8?[mid,high,(t-.45)/.35]:[high,snow,(t-.8)/.2]
   color=a.reduce((n,v,k)=>n*256+Math.round(v+(b[k]-v)*f),0)
   if(mode==='contour'&&((x&&Math.floor(at(i-1,h0)/interval)!==Math.floor(y/interval))||(z&&Math.floor(at(i-w,h0)/interval)!==Math.floor(y/interval))))shade*=.53
  }else if(mode==='water'){
   if(r.water[i]){color=0x55ceeb;shade=1-.07*Math.min(10,r.water[i])}
   else{color=0x545f64;shade*=.84}
  }else if(mode==='diff'&&before){
   const f=r.comparison?.flags[i]
   const k=f!==undefined?(f&8?3:f&1?0:f&2?1:f&4?4:2):
    before.heights[i]===undefined||before.flags[i]&1||r.flags[i]&1?3:
    before.heights[i]!==y?0:before.tops[i]!==r.tops[i]||before.levels[i]!==r.levels[i]||
    before.palette[before.states[i]]!==r.palette[r.states[i]]?1:
    before.biomePalette[before.biomes[i]]!==r.biomePalette[r.biomes[i]]?5:2
   totals[k]++
   color=[0xf6b34c,0x75b4fb,0x495d56,0xb779be,0x686970,0x60dbcd][k]
   shade=k===2?shade:1
  }
  if(r.flags[i]&1){color=0x965a92;shade=(x+z)%2?.83:1}
  else if(r.flags[i]&2&&mode!=='diff'&&(x+z)%3===0)color=0xc17067
  const j=i*4
  image.data[j]=((color>>16)&255)*shade
  image.data[j+1]=((color>>8)&255)*shade
  image.data[j+2]=(color&255)*shade
  image.data[j+3]=255
 }
 g.putImageData(image,0,0)
 let legend=lo<=hi?'地面 Y '+lo+' – '+hi:'未测得裸地'
 if(mode==='contour')legend+=' · 等高距 '+interval+' 格'
 if(mode==='diff'){
  const q=r.comparison
  legend='黄 高差 '+(q?.elevation??totals[0])+' · 蓝 材料 '+(q?.material??totals[1])+
   (totals[5]?' · 青 群系 '+totals[5]:'')+(q?.missing?' · 灰 地下未提供 '+q.missing:'')+
   ' · 紫 未知 '+(q?.unknown??totals[3])+(q?.cells?' · 方块差异 '+q.changed+' / '+q.cells:'')
 }
 if(mode==='biome')legend='近似色 · '+r.biomePalette.slice(1,6).map(short).join(' / ')
 if(mode==='water')legend='蓝色越深，水深越大 · 干地灰显'
 return {el,legend}
}

type Transform={r:TerrainRaster,x:number,y:number,k:number,panel:number}
export type MapHandlers={
 pick:(p:Pair,original:boolean)=>void
 section:(start:Pair,end:Pair,original:boolean)=>void
 paint?:(p:Pair,phase:'start'|'move'|'end',e:PointerEvent)=>boolean
 overlay?:(g:CanvasRenderingContext2D,m:Transform)=>void
 hover?:(p:Pair,original:boolean)=>void
}
export function terrainMap(actions:MapHandlers){
 const canvas=$<HTMLCanvasElement>('ntMap'),g=canvas.getContext('2d')!
 const sheet=$('ntSheet'),hover=$('ntHover'),profile=$('ntProfile')
 const section=$('ntTransect'),cut=section.querySelector('canvas')!
 const controls=document.querySelectorAll<HTMLButtonElement>('#ntWorkspace [data-layer]')
 let original:TerrainRaster|undefined,after:TerrainRaster|undefined,mode:Mode='relief'
 let tiles:{r:TerrainRaster,el:HTMLCanvasElement,legend:string,label:string}[]=[]
 let boxes:Transform[]=[],zoom=1,panX=0,panY=0
 let ref:Pair|undefined,end:Pair|undefined,pick:Pair|undefined
 let drag:{x:number,y:number}|undefined,drawing=false,selecting=false
 function refresh(){
  tiles=[]
  const add=(r:TerrainRaster,t:Mode,label:string)=>tiles.push({r,...tile(r,t,original),label})
  if(mode==='compare'&&original&&after){
   add(original,'relief','原场地');add(after,'relief','设计后')
  }else{
   const r=mode==='original'?original:after??original
   if(r)add(r,mode,r===original?'原场地':'设计后')
  }
  controls.forEach(b=>{
   b.classList.toggle('on',mode===b.dataset.layer)
   b.disabled=!after&&['diff','compare'].includes(b.dataset.layer!)
  })
  $('ntLegend').title=$('ntLegend').textContent=tiles.at(-1)?.legend??'读取地表中…'
  draw()
 }
 function draw(){
  const w=sheet.clientWidth,h=sheet.clientHeight,dpr=devicePixelRatio||1
  if(!w||!h)return
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
   canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)
  }
  g.setTransform(dpr,0,0,dpr,0,0);g.clearRect(0,0,w,h);g.imageSmoothingEnabled=false
  boxes=[]
  for(let i=0;i<tiles.length;i++){
   const {r,el,label}=tiles[i],pw=w/tiles.length
   const k=zoom*Math.max(.05,Math.min((pw-34)/r.width,(h-58)/r.depth))
   const x=Math.round(i*pw+(pw-r.width*k)/2+panX),y=Math.round(10+(h-r.depth*k)/2+panY)
   const b={r,x,y,k,panel:i};boxes.push(b)
   g.save();g.beginPath();g.rect(i*pw,0,pw,h);g.clip()
   g.drawImage(el,x,y,r.width*k,r.depth*k)
   const project=(p:Pair)=>[x+(p.x-r.area.minX+.5)*k,y+(p.z-r.area.minZ+.5)*k] as const
   if(ref&&end){
    g.beginPath();g.moveTo(...project(ref));g.lineTo(...project(end))
    g.lineWidth=4;g.strokeStyle='#1d2731';g.stroke()
    g.lineWidth=2;g.strokeStyle='#ffdc8b';g.stroke()
   }
   const point=selecting?ref:pick
   if(point){
    g.beginPath();g.arc(...project(point),Math.max(5,k*.6),0,Math.PI*2)
    g.lineWidth=4;g.strokeStyle='#172031';g.stroke()
    g.lineWidth=2;g.strokeStyle='#fff';g.stroke()
   }
   if(mode!=='compare'||i>0)actions.overlay?.(g,b)
   g.fillStyle='#151a21dc';g.fillRect(i*pw+9,8,158,24)
   g.font='12px "Microsoft YaHei UI"';g.fillStyle='#eef3fa'
   g.fillText(label+'   '+r.width+' × '+r.depth+' 格',i*pw+18,25)
   g.restore()
  }
  if(tiles.length===2){g.fillStyle='#667080';g.fillRect(w/2,0,1,h)}
 }
 function at(e:PointerEvent|WheelEvent){
  const b=boxes[Math.min(boxes.length-1,Math.floor(e.offsetX/sheet.clientWidth*boxes.length))]
  if(!b)return
  const {r,k}=b,x=Math.floor((e.offsetX-b.x)/k),z=Math.floor((e.offsetY-b.y)/k)
  if(x<0||x>=r.width||z<0||z>=r.depth)return
  return {p:{x:r.area.minX+x,z:r.area.minZ+z},i:z*r.width+x,r}
 }
 function layer(m:Mode){mode=m;refresh()}
 controls.forEach(b=>b.onclick=()=>layer(b.dataset.layer as Mode))
 $('ntFit').onclick=()=>{zoom=1;panX=panY=0;draw()}
 canvas.oncontextmenu=e=>e.preventDefault()
 canvas.onwheel=e=>{
  e.preventDefault()
  const prev=zoom,pw=sheet.clientWidth/(boxes.length||1),cx=(Math.floor(e.offsetX/pw)+.5)*pw
  zoom=clamp(zoom*Math.exp(-.0015*e.deltaY),1,48)
  panX=zoom===1?0:panX+(e.offsetX-cx-panX)*(1-zoom/prev)
  panY=zoom===1?0:panY+(e.offsetY-sheet.clientHeight/2-10-panY)*(1-zoom/prev)
  draw()
 }
 profile.onclick=()=>{
  selecting=!selecting;profile.classList.toggle('on',selecting)
  ref=end=undefined;section.hidden=true;draw()
  if(selecting)hover.textContent='在地图上依次点选起点和终点'
 }
 $('ntHideSection').onclick=()=>{section.hidden=true;ref=end=undefined;draw()}

 canvas.onpointerdown=e=>{
  canvas.setPointerCapture(e.pointerId)
  if(e.button!==0||e.altKey){drag={x:e.clientX,y:e.clientY};return}
  const q=at(e)
  if(!q)return
  const {p,r}=q
  if(selecting){
   if(!ref)ref=p
   else{
    selecting=false;profile.classList.remove('on')
    end=p;actions.section(ref,end,r===original)
   }
  }else if(mode!=='compare'&&mode!=='original'&&actions.paint?.(p,'start',e))drawing=true
  else{pick=p;actions.pick(p,r===original)}
  draw()
 }
 canvas.onpointermove=e=>{
  if(drag){panX+=e.clientX-drag.x;panY+=e.clientY-drag.y;drag={x:e.clientX,y:e.clientY};draw();return}
  const q=at(e)
  if(!q)return
  const {p,r,i}=q,b=r.biomePalette[r.biomes[i]]
  const d=after?.comparison?.delta[i],moved=original&&after&&
    (original.area.minX!==after.area.minX||original.area.minZ!==after.area.minZ)
  const pos=moved&&original&&after?'原 '+(original.area.minX+i%r.width)+' / '+(original.area.minZ+Math.floor(i/r.width))+
    ' → 目标 '+(after.area.minX+i%r.width)+' / '+(after.area.minZ+Math.floor(i/r.width)):'X '+p.x+'   Z '+p.z
  hover.title=hover.textContent=pos+'  ·  裸地 '+yText(r.heights[i])+(d?'  高差 '+(d>0?'+':'')+d:'')+'  顶 '+yText(r.tops[i])+
    '  水深 '+r.water[i]+'  '+short(r.palette[r.states[i]])+'  /  '+short(b)+(r.flags[i]&2?' · 已保护':'')
  if(drawing){actions.paint?.(p,'move',e);draw()}
  else if(selecting&&ref){end=p;draw()}
  else actions.hover?.(p,r===original)
 }
 canvas.onpointerup=e=>{
  if(drawing)actions.paint?.(at(e)?.p??{x:NaN,z:NaN},'end',e)
  drawing=false;drag=undefined;draw()
 }
 canvas.onpointercancel=()=>{drawing=false;drag=undefined}
 const resize=new ResizeObserver(draw)
 resize.observe(sheet)
 function transect(columns:Column[],a:Bounds){
  const ctx=cut.getContext('2d')!,biomes=mode==='biome'
  section.hidden=false
  cut.width=columns.length;cut.height=a.maxY-a.minY+1
  columns.forEach((c,i)=>{
   for(const run of c.runs){
    if(!biomes&&run.state?.endsWith(':air'))continue
    ctx.fillStyle=hex(biomes?biomeColor(run.biome):run.state?Number(colorForBlock(run.state)):0x965a92)
    ctx.fillRect(i,a.maxY-run.hi,1,run.hi-run.lo+1)
   }
  })
  cut.onpointermove=e=>{
   const col=columns[Math.min(columns.length-1,Math.floor(e.offsetX/cut.clientWidth*cut.width))]
   const y=a.maxY-Math.floor(e.offsetY/cut.clientHeight*cut.height)
   const run=col?.runs.find(r=>r.lo<=y&&y<=r.hi)
   if(col)hover.textContent='剖面   '+[col.x,y,col.z].join(' / ')+'  ·  '+short(run?.state??'')+'  '+short(run?.biome??'')+'  '+(run?.rule??'')
  }
  cut.onclick=e=>{
   const col=columns[Math.min(columns.length-1,Math.floor(e.offsetX/cut.clientWidth*cut.width))]
   if(col){pick={x:col.x,z:col.z};actions.pick(pick,mode==='original');draw()}
  }
 }
 return {
  show:(a?:TerrainRaster,b?:TerrainRaster)=>{original=a;after=b;if(!b&&(mode==='diff'||mode==='compare'))mode='relief';refresh()},
  transect,draw,layer,locate:(q:Pair)=>{pick=q;zoom=1;panX=panY=0;draw()},
  close:()=>resize.disconnect()
 }
}
