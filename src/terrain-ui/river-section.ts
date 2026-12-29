import {$} from '../api'
import {field,get,icon,input,modal,select} from '../ui'
import {colorForBlock} from '../../world/colors.cjs'
import type {MaterialMix} from '../terrain/recipe-types'
import type {RiverBank,RiverSegment} from '../terrain/tool-types'
import {riverDepth,bankHeight} from '../terrain/river-layout'

type Part='bed'|'left'|'right'
type Scale={lo:number,hi:number}
type Geometry={x:number,y:number,dx:number,dy:number,count:number}
const names={bed:'河床',left:'左岸',right:'右岸'}
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n))
const el=(key:string)=>get('rv'+key)
function values(s:RiverSegment,part:Part){
 if(part==='bed')return s.profile??Array.from({length:s.width},(_,i)=>riverDepth(s,i-Math.floor(s.width/2)))
 const b=s[part]
 return b.steps??Array.from({length:b.width},(_,i)=>bankHeight(b,i+1)??0)
}
function setValues(s:RiverSegment,part:Part,list:number[]){
 if(part==='bed'){s.profile=list;s.depth=Math.max(...list)}
 else s[part].steps=list
}

// Keep only cross-section edits. Replaying a drawing must never revert a
// material change, fixture, seed or control point edited in the meantime.
function snapshot(s:RiverSegment){
 return {width:s.width,leftWidth:s.left.width,rightWidth:s.right.width,depth:s.depth,
  bed:s.profile?.slice(),left:s.left.steps?.slice(),right:s.right.steps?.slice()}
}
type Snapshot=ReturnType<typeof snapshot>
function drawingHistory(){
 const timelines=new WeakMap<RiverSegment,{states:Snapshot[],index:number}>()
 const same=(a:Snapshot,b:Snapshot)=>JSON.stringify(a)===JSON.stringify(b)
 const fits=(s:RiverSegment,a:Snapshot)=>a.width===s.width&&a.leftWidth===s.left.width&&a.rightWidth===s.right.width
 function current(s:RiverSegment,at:Snapshot){
  const h=timelines.get(s)
  if(!h)return
  // This also invalidates both directions after a width change, a
  // reset to the automatic bed/bank, or a bank-to-bank copy.
  if(same(h.states[h.index],at))return h
  timelines.delete(s)
 }
 function record(s:RiverSegment,before:Snapshot){
  if(!fits(s,before)){timelines.delete(s);return}
  const after=snapshot(s)
  if(same(before,after))return
  const h=current(s,before)??{states:[before],index:0}
  h.states.splice(h.index+1,Infinity,after)
  if(h.states.length>21)h.states.shift()
  h.index=h.states.length-1
  timelines.set(s,h)
 }
 function move(s:RiverSegment,direction:1|-1){
  const h=current(s,snapshot(s))
  if(!h)return false
  const next=h.states[h.index+direction]
  if(!next||!fits(s,next))return false
  h.index+=direction
  s.depth=next.depth
  if(next.bed)s.profile=next.bed.slice()
  else delete s.profile
  for(const side of ['left','right'] as const){
   const steps=next[side]
   if(steps)s[side].steps=steps.slice()
   else delete s[side].steps
  }
  return true
 }
 return {record,move,current}
}
function slot(s:RiverSegment,i:number):{part:Part,column:number}{
 const j=i-s.left.width
 return j<0?{part:'left',column:-j-1}:j<s.width?{part:'bed',column:j}:{part:'right',column:j-s.width}
}
// Preserve authored steps when a reach is resized. The left bank's
// first entry is always the water's edge, even though it is drawn last.
export function resizeProfile(list:number[],width:number){
 return Array.from({length:width},(_,i)=>list[Math.floor((i+.5)*list.length/width)])
}
const color=(m:MaterialMix)=>'#'+colorForBlock(m.reduce((x,z)=>z.weight>x.weight?z:x).state).toString(16).padStart(6,'0')
function diagram(s:RiverSegment,level:number,fill:boolean,selected:number,locked?:Scale){
 const depths=values(s,'bed'),left=values(s,'left'),right=values(s,'right')
 const depth=Math.max(...depths),high=Math.max(0,...left,...right)
 const large=selected>=0
 const scale=locked??{lo:large?Math.min(128,Math.max(7,depth+2)):depth,hi:large?Math.min(32,Math.max(5,high+2)):high}
 const {lo,hi}=scale
 const count=left.length+depths.length+right.length
 const x=large?44:12,top=large?28:26,end=large?310:106
 const dx=(large?632:236)/count,dy=(end-top)/(lo+hi+1),y=top+hi*dy
 const a=x+dx*left.length,b=a+dx*depths.length
 const label='宽 '+depths.length+' 格 · 最深 '+depth+' 格'
 const size=large?'720 344':'260 130'
 const text=(cx:number,cy:number,t:string,c='#d6e3ee',anchor='middle')=>
  '<text x="'+cx+'" y="'+cy+'" text-anchor="'+anchor+'" fill="'+c+'">'+t+'</text>'
 const rect=(u:number,v:number,w:number,h:number,c:string)=>
  '<rect x="'+u+'" y="'+v+'" width="'+w+'" height="'+h+'" fill="'+c+'"/>'
 let body=''
 if(large){
  const step=Math.max(1,Math.ceil((hi+lo)/10))
  for(let n=-Math.floor(lo/step)*step;n<=hi;n+=step){
   const v=y-dy*n
   body+=rect(x,v,632,1,'#304052')+text(x-9,v+4,(n>0?'+':'')+n,'#97adbf','end')
  }
 }
 // The workspace below the channel can extend well past the design
 // footing. Distinguish untouched ground from the chosen liner blocks.
 const footing=y+depth*dy
 body+='<defs><pattern id="rvGroundHatch" width="10" height="10" patternUnits="userSpaceOnUse">'+
  '<rect width="10" height="10" fill="#302b2a"/><path d="M0 10L10 0" stroke="#473d37"/></pattern></defs>'+
  rect(x,y,dx*count,end-y,'url(#rvGroundHatch)')
 function bank(p:RiverBank,levels:number[],start:number,c:string){
  if(!levels.length)return
  const cap=color(p.cap??p.material),wall=color(p.wall??p.material),base=color(p.base??p.material)
  const follows=bankHeight(p,1)===undefined
  levels.forEach((h,i)=>{
   const u=start+i*dx,v=y-h*dy
   if(!follows)body+=rect(u,v,dx+.1,footing-v,wall)+rect(u,footing,dx+.1,dy,base)
   body+=rect(u,v,dx+.1,dy,cap)+
    '<path d="M'+u+' '+v+'h'+dx+'" stroke="'+c+'" stroke-width="2" '+(follows?'stroke-dasharray="4 2"':'')+'/>'
  })
 }
 bank(s.left,left.slice().reverse(),x,'#83e0b1')
 bank(s.right,right,b,'#ffcd83')
 // Match applyWater for a straight reach. Natural beds are one block
 // thick. Artificial steps also clad the face exposed to the deeper cell.
 const bed=color(s.bed),water=fill?'#217da8':'#171e27'
 depths.forEach((d,i)=>{
  const low=s.preset==='natural'?d:Math.max(d,depths[i-1]??d,depths[i+1]??d)
  const u=a+i*dx
  body+=rect(u,y,dx+.1,d*dy,water)+rect(u,y+d*dy,dx+.1,(low-d+1)*dy,bed)
 })
 body+='<path d="M'+a+' '+y+'H'+b+'" stroke="#90dfff" stroke-width="2" '+(fill?'':'stroke-dasharray="4 2"')+'/>'
 if(large){
  body+=text(718,footing+4,'−'+depth,'#b2c3d4','end')
  if(dx>=6)for(let i=1;i<count;i++)body+=rect(x+dx*i,top,.7,end-top,'#10263370')
  const u=x+dx*selected
  body+=rect(u,top,Math.max(1,dx),end-top,'#ffe29930')+rect(u,top,Math.max(2,dx),3,'#ffe19b')
  for(const cut of [a,b])body+='<path d="M'+cut+' '+top+'V'+end+'" stroke="#d7edff" stroke-dasharray="4 4" opacity=".65"/>'
 }
 const mid=large?360:130
 return {x,y,dx,dy,count,svg:'<svg viewBox="0 0 '+size+'" role="img" aria-label="'+label+'">'+
  text(mid,large?18:16,label)+body+
  text(x,end+(large?23:17),'左岸'+(large?' '+s.left.width+' 格':''),'#83e0b1','start')+
  text(mid*2-x,end+(large?23:17),'右岸'+(large?' '+s.right.width+' 格':''),'#ffcd83','end')+
  text(mid,end+(large?23:17),(fill?'水面':'干渠 · 水位')+' Y '+level)+'</svg>',scale}
}

export function sectionEditor(active:()=>RiverSegment,valid:()=>boolean,change:()=>void,readOnly:boolean){
 const section=$('rvSection'),preview=$('rvSketch'),host=$('ntViewer')
 const panel=document.createElement('section')
 panel.id='rvDrawing';panel.hidden=true
 panel.innerHTML='<div class="rvDrawTitle"><b>绘制横断面</b><span id="rvDrawInfo"></span>'+
  '<button type="button" class="bordered" id="rvDone">'+icon('Check')+'返回地图</button></div>'+
  '<div class="rvDrawBody"><div id="rvCanvas"></div>'+
  '<p>拖绘河床和两岸，按住 Shift 画等高台阶。河床从左往右数，两岸从水边往外数。暗色斜纹表示原土层。</p>'+
  '<div class="rvPrecision">'+field('区域',select('rvSlice','bed',names))+
  field('第几格',input('rvColumn',1,'number','min="1" step="1"'))+
  field('水深',input('rvValue',1,'number','min="1" max="128" step="1"'))+'</div>'+
  '<div id="rvArray">'+input('rvValues','','text','aria-label="整行数值" maxlength="4096" spellcheck="false"')+
  '<button type="button" class="bordered" id="rvSetValues">应用整行</button></div>'+
  '<p id="rvDrawNote" role="status"></p></div>'
 host.append(panel)
 let part:Part='bed',column=0,level=0,fill=true
 let geometry:Geometry&{scale:Scale}
 let stroke:{i:number,h:number,first:number,id:number,scale:Scale,owner:RiverSegment,before:Snapshot}|undefined
 const inside=()=>!panel.hidden
 const button=$<HTMLButtonElement>('rvDraw')
 const undo=$<HTMLButtonElement>('rvUndo'),redo=$<HTMLButtonElement>('rvRedo'),history=drawingHistory()
 function replay(direction:1|-1){
  if(!readOnly&&inside()&&!stroke&&valid()&&history.move(active(),direction))change()
 }
 undo.onclick=()=>replay(-1)
 redo.onclick=()=>replay(1)
 function render(){
  const s=active()
  if(stroke&&stroke.owner!==s)stroke=undefined
  const h=stroke||readOnly?undefined:history.current(s,snapshot(s))
  undo.disabled=!h?.index
  redo.disabled=!h||h.index+1>=h.states.length
  if(part!=='bed'&&!s[part].width)part='bed'
  const list=values(s,part)
  column=clamp(column,0,list.length-1)
  const index=part==='left'?s.left.width-column-1:s.left.width+(part==='bed'?0:s.width)+column
  const diagramData=diagram(s,level,fill,inside()?index:-1,stroke?.scale)
  geometry=diagramData
  section.innerHTML=diagramData.svg
  if(!inside())return
  const select=el('Slice') as unknown as HTMLSelectElement
  select.value=part
  for(const opt of select.options)opt.disabled=opt.value==='left'?!s.left.width:opt.value==='right'&&!s.right.width
  el('Column').max=String(list.length)
  el('Column').value=String(column+1)
  const value=el('Value')
  value.previousElementSibling!.textContent=part==='bed'?'水深':'岸高'
  value.min=part==='bed'?'1':'0'
  value.max=part==='bed'?'128':'32'
  value.value=String(list[column])
  el('Values').value=list.join(' ')
  $('rvDrawInfo').textContent=names[part]+' · 第 '+(column+1)+' 格'
  $('rvDrawNote').textContent=names[part]+'共 '+list.length+' 格，整行可用空格或逗号分隔。'+(part==='bed'?'水深 1–128 格。':'岸高 0–32 格，0 表示与水面齐平。')
  $('rvDrawNote').className=''
 }
 function display(open:boolean){
  if(open&&(readOnly||!valid()))return
  stroke=undefined
  panel.hidden=!open
  button.hidden=open
  $('rvHistory').hidden=!open
  button.setAttribute('aria-expanded',String(open))
  ;(open?$('rvCanvas'):preview).append(section)
  render()
 }
 const cancel=(event:Event)=>{if(inside()){event.preventDefault();display(false)}}
 modal.addEventListener('cancel',cancel)
 modal.addEventListener('close',()=>modal.removeEventListener('cancel',cancel),{once:true})
 button.onclick=()=>display(true)
 $('rvDone').onclick=()=>display(false)
 $('ntRun').addEventListener('click',()=>{if(inside())display(false)})
 el('Slice').onchange=()=>{part=el('Slice').value as Part;column=0;render()}
 el('Column').oninput=()=>{
  const n=el('Column').valueAsNumber
  if(Number.isInteger(n)&&el('Column').validity.valid){column=n-1;render()}
 }
 el('Column').onchange=render
 el('Value').oninput=()=>{
  const n=el('Value').valueAsNumber
  if(!Number.isInteger(n)||!el('Value').validity.valid)return
  const s=active(),before=snapshot(s),list=values(s,part)
  list[column]=n
  setValues(s,part,list)
  history.record(s,before)
  change()
 }
 el('Value').onchange=render
 $('rvSetValues').onclick=()=>{
  const list=el('Values').value.trim().split(/[\s,，]+/).map(v=>v?Number(v):NaN)
  const length=values(active(),part).length
  const lo=part==='bed'?1:0,hi=part==='bed'?128:32
  if(list.length!==length||!list.every(n=>Number.isInteger(n)&&n>=lo&&n<=hi)){
   $('rvDrawNote').textContent='请填写 '+length+' 个 '+lo+'–'+hi+' 的整数。'
   $('rvDrawNote').className='warn'
   return
  }
  const s=active(),before=snapshot(s)
  setValues(s,part,list);history.record(s,before);change()
 }
 el('Values').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('rvSetValues').click()}}
 function paint(e:PointerEvent){
  const svg=section.querySelector('svg')!,matrix=svg.getScreenCTM()
  if(!matrix)return
  const pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse())
  const {x,y,dx,dy,count,scale}=geometry
  if(!stroke&&(pt.x<x||pt.x>x+count*dx||pt.y<24||pt.y>314))return
  const i=clamp(Math.floor((pt.x-x)/dx),0,count-1)
  const h=stroke&&e.shiftKey?stroke.first:clamp(Math.round((y-pt.y)/dy),-scale.lo,scale.hi)
  const first=!stroke
  const s=active()
  const last=stroke??{i,h,first:h,id:e.pointerId,scale,owner:s,before:snapshot(s)}
  for(let j=Math.min(i,last.i);j<=Math.max(i,last.i);j++){
   const cell=slot(s,j),v=i===last.i?h:Math.round(last.h+(h-last.h)*(j-last.i)/(i-last.i))
   const list=values(s,cell.part)
   list[cell.column]=cell.part==='bed'?clamp(-v,1,128):clamp(v,0,32)
   setValues(s,cell.part,list)
  }
  stroke={...last,i,h}
  ;({part,column}=slot(s,i))
  if(first)change()
  else render()
 }
 section.onpointerdown=e=>{
  if(!inside()||readOnly||e.button!==0||stroke||!valid())return
  e.preventDefault()
  section.setPointerCapture(e.pointerId)
  paint(e)
 }
 section.onpointermove=e=>{if(stroke?.id===e.pointerId)paint(e)}
 section.onpointerup=section.onpointercancel=section.onlostpointercapture=e=>{
  if(stroke?.id!==e.pointerId)return
  history.record(stroke.owner,stroke.before)
  stroke=undefined;change()
 }
 return (y:number,wet:boolean)=>{level=y;fill=wet;render()}
}
