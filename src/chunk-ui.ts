import {$,invoke,escapeHtml as esc,errorText} from './api'
import {btn,close,dialog,field,get,icon,modal,number,select} from './ui'
import type {Bounds,Point,World,Zone} from './model'
import type {ChunkOperation,ChunkReport} from '../world/index.cjs'

type Controls={
 current:()=>boolean
 busy:(value:boolean)=>void
 mark:(bounds:Bounds,protect:boolean)=>void
 updated:(world:World)=>void
}
type Result={report:ChunkReport,world?:World,path:string}
const chunk=(value:number)=>Math.floor(value/16)
function bytes(value=0){
 const units=['B','KiB','MiB','GiB','TiB']
 let index=0
 while(value>=1024&&index<units.length-1){value/=1024;index++}
 return Math.ceil(value*10)/10+' '+units[index]
}
function metrics(report?:ChunkReport){
 const counts={'已选':report?.selected,'已生成':report?.present,'无地形':report&&report.selected-report.present-report.invalid,'受保护':report?.protected,'将删除':report?.affected}
 return Object.entries(counts).map(([name,count])=>'<div><small>'+name+'</small><b>'+(count??'—')+'</b></div>').join('')
}

const states=['空','待删除','受保护','异常','出生点']
const colors=['#434c59','#6ea5ee','#5bcaac','#fa8078','#ffe197']
const state=(bits:number)=>bits&16?3:bits&8?2:bits&7?1:0
const legend=states.map((label,i)=>'<span><i style="background:'+colors[i]+'"></i>'+label+'</span>').join('')

function drawGrid(rect:NonNullable<ChunkOperation['rect']>,grid?:Uint8Array){
 const width=rect.maxCx-rect.minCx+1,depth=rect.maxCz-rect.minCz+1
 const canvas=$<HTMLCanvasElement>('chunkGrid'),ctx=canvas.getContext('2d')
 const hover=$('chunkHover'),map=$('chunkMap')
 map.hidden=hover.hidden=!ctx||grid?.length!==width*depth
 if(!ctx||!grid||map.hidden)return
 const scale=Math.min(160,308/width,256/depth)
 const w=canvas.width=Math.max(16,Math.floor(width*scale))
 const h=canvas.height=Math.max(16,Math.floor(depth*scale))
 const cols=Math.min(width,w),rows=Math.min(depth,h)
 const gap=Math.min(w/cols,h/rows)>=6?1:0
 // Keep the most important chunk per pixel for both colour and coordinates.
 const cells=new Int32Array(cols*rows).fill(-1)
 const priority=(i:number)=>grid[i]&32?4:state(grid[i])
 for(let i=0;i<grid.length;i++){
  const col=Math.floor(i%width*cols/width),row=Math.floor(Math.floor(i/width)*rows/depth)
  const k=row*cols+col
  if(cells[k]<0||priority(i)>priority(cells[k]))cells[k]=i
 }
 let spawn=-1
 for(let k=0;k<cells.length;k++){
  const bits=grid[cells[k]],x=k%cols,z=Math.floor(k/cols)
  const left=Math.ceil(x*w/cols),top=Math.ceil(z*h/rows)
  ctx.fillStyle=colors[state(bits)]
  ctx.fillRect(left,top,Math.ceil((x+1)*w/cols)-left-gap,Math.ceil((z+1)*h/rows)-top-gap)
  if(bits&32)spawn=k
 }
 if(spawn!==-1){
  const x=(spawn%cols+.5)*w/cols,y=(Math.floor(spawn/cols)+.5)*h/rows
  ctx.translate(Math.max(7,Math.min(w-7,x)),Math.max(7,Math.min(h-7,y)))
  ctx.rotate(Math.PI/4);ctx.fillStyle=colors[4];ctx.strokeStyle='#14171c';ctx.lineWidth=2
  ctx.fillRect(-4,-4,8,8);ctx.strokeRect(-4,-4,8,8)
 }
 const header=$('chunkLocation'),info=$('chunkData')
 const describe=(i:number)=>{
  const bits=grid[i]
  header.textContent='区块 X '+(rect.minCx+i%width)+'　Z '+(rect.minCz+Math.floor(i/width))+'　·　'+states[state(bits)]
  const parts=[bits&1?'地形':'',bits&2?'实体':'',bits&4?'兴趣点':'',bits&8?'受保护':'',bits&16?'索引异常':'',bits&32?'出生点':'']
  info.textContent=parts.filter(Boolean).join('　·　')||'无地形、实体或兴趣点数据'
 }
 const reset=()=>{
  if(grid.length===1)return describe(0)
  header.textContent=width+' × '+depth+' 区块　·　+X 向右，+Z 向下'
  info.textContent=cells.length<grid.length?'已压缩显示。悬停查看该像素代表的区块。':'悬停在右侧地图上，查看区块坐标与数据类型。'
 }
 canvas.onpointermove=e=>{
  const x=Math.min(cols-1,Math.floor(e.offsetX*cols/w))
  const z=Math.min(rows-1,Math.floor(e.offsetY*rows/h))
  describe(cells[z*cols+x])
 }
 canvas.onpointerleave=reset
 canvas.hidden=false
 reset()
}

export function manageChunks(w:World,at:Point,area:Bounds|undefined,zones:Zone[],controls:Controls){
 const coord=(label:string,key:string,value:number)=>field(label,number(key,chunk(value),-1874999,1874998),true)
 dialog('区块管理','<section id="chunkManager">'+
  '<div class="sub">'+esc(w.name)+'　'+esc(w.dimension)+'　·　区块坐标（每区块 16 × 16 格）</div>'+
  '<div class="chunkOverview"><div class="chunkOptions">'+
  '<div class="chunkCoords">'+coord('起点 X','minCx',area?.minX??at.x)+coord('起点 Z','minCz',area?.minZ??at.z)+
  coord('终点 X','maxCx',area?.maxX??at.x)+coord('终点 Z','maxCz',area?.maxZ??at.z)+'</div>'+
  '<div class="code" id="chunkRange"></div>'+
  '<div class="row"><button id="chunkSingle">仅选起点区块</button>'+
  '<button class="bordered" id="chunkAlign">'+icon('SquareDashed')+'对齐选区</button>'+
  '<button class="bordered" id="chunkProtect">'+icon('ShieldCheck')+'保护这些区块</button></div>'+
  '<div class="row quantities" id="chunkCounts"></div>'+
  '<div class="sub" id="chunkDetails" aria-live="polite"></div>'+
  '<div id="chunkHover"><div id="chunkLocation"></div><div id="chunkData" class="sub"></div></div></div>'+
  '<div id="chunkMap"><div class="chunkPlot"><canvas id="chunkGrid" aria-label="区块选区地图，向右为 X 正方向，向下为 Z 正方向" hidden></canvas></div>'+
  '<div class="chunkLegend">'+legend+'</div></div></div>'+
  field('删除方式',select('chunkMode','copy',{copy:'在存档副本中删除（推荐）',in_place:'备份后在原存档中删除'}))+
  '<div id="chunkNotice" class="sub"></div>'+
  '<div class="sub">请先退出世界并停服。删除覆盖全高度，包含实体和兴趣点。与保护区重叠的区块会跳过。下次加载时区块可能重新生成。工程草稿保持不变。</div>'+
  '<div id="chunkEstimate" role="status"></div>'+
  '<div class="actions">'+btn('close','','取消')+
  '<button id="chunkPreview" class="primary" disabled>预览删除</button>'+
  '<button id="chunkDelete" hidden></button></div></section>')

 const root=$('chunkManager'),status=$('chunkEstimate'),details=$('chunkDetails')
 const preview=$<HTMLButtonElement>('chunkPreview'),remove=$<HTMLButtonElement>('chunkDelete')
 const align=$<HTMLButtonElement>('chunkAlign'),protect=$<HTMLButtonElement>('chunkProtect')
 const active=()=>root.isConnected&&modal.open
 const check=()=>{if(!controls.current())throw Error('存档或工程已变化，请重新打开区块管理')}
 const mode=()=>get('chunkMode').value==='in_place'?'in_place':'copy'
 const read=(key:string)=>{
  const el=get(key)
  if(!el.checkValidity()||!Number.isInteger(el.valueAsNumber))throw Error('请输入范围在 −1,874,999 到 1,874,998 的整数区块坐标')
  return el.valueAsNumber
 }
 function rectangle(){
  const x=read('minCx'),z=read('minCz'),x2=read('maxCx'),z2=read('maxCz')
  const minCx=Math.min(x,x2),minCz=Math.min(z,z2),maxCx=Math.max(x,x2),maxCz=Math.max(z,z2)
  const width=maxCx-minCx+1,depth=maxCz-minCz+1
  const regions=(Math.floor(maxCx/32)-Math.floor(minCx/32)+1)*(Math.floor(maxCz/32)-Math.floor(minCz/32)+1)
  if(width*depth>65536||regions>256)throw Error('一次最多选择 65,536 个区块，且不超过 256 个区域文件。请缩小范围。')
  return {minCx,minCz,maxCx,maxCz}
 }
 function bounds(full:boolean):Bounds{
  const r=rectangle(),y=Math.max(w.minY,Math.min(w.maxY,at.y))
  return {minX:r.minCx*16,maxX:r.maxCx*16+15,minZ:r.minCz*16,maxZ:r.maxCz*16+15,
   minY:full?w.minY:area?.minY??y,maxY:full?w.maxY:area?.maxY??y}
 }
 function mark(full:boolean){
  try{check();const b=bounds(full);controls.mark(b,full);close()}
  catch(e){$('dialogError').textContent=errorText(e)}
 }
 align.onclick=()=>mark(false)
 protect.onclick=()=>mark(true)

 let revision=0,timer=0,lastInput=''
 const values=()=>['minCx','minCz','maxCx','maxCz','chunkMode'].map(k=>get(k).value).join(',')
 function show(report:ChunkReport,plan:boolean,rect:ReturnType<typeof rectangle>){
  const local=report.mode==='in_place'
  drawGrid(rect,report.grid)
  $('chunkCounts').innerHTML=metrics(report)
  details.textContent='实体数据 '+report.entities+' 区块　·　兴趣点 '+report.poi+' 区块　·　异常索引 '+report.invalid+' 区块'
  if(report.spawn)details.innerHTML+='<br><span class="warn">范围包含世界出生点，请核对坐标。</span>'
  $('dialogError').textContent=report.blocked||''
  const allowed=report.affected>0&&!report.blocked
  preview.disabled=!allowed
  status.textContent=!report.affected&&!report.blocked?'没有可删除的区块。':''
  if(!plan||!allowed||!report.confirm)return
  status.textContent=(local?'备份盘需 ':'副本盘需 ')+bytes(report.requiredBytes)+
   (local?'　·　原盘临时空间 '+bytes(report.temporaryBytes):'')+'　·　预计节省 '+bytes(report.reclaimedBytes)
  preview.hidden=true
  remove.hidden=false
  remove.className=local?'bordered danger':'primary'
  remove.textContent=local?'选择备份目录并确认…':'选择目录并生成副本…'
  remove.onclick=()=>write(report)
 }
 function query(plan=false){
  const id=++revision,local=mode()==='in_place'
  lastInput=values()
  clearTimeout(timer)
  preview.disabled=true;preview.hidden=false;remove.hidden=true
  $('dialogError').textContent='';status.textContent=''
  $('chunkNotice').innerHTML=local?'<span class="warn">原存档将被修改，工程撤销无法恢复。先备份受影响的区域文件，需 JDK 17 锁定世界。</span>':'复制整个世界，在副本中删除区块。原存档保持不变。'
  if(!plan){
   $('chunkCounts').innerHTML=metrics();details.textContent='';$('chunkRange').textContent=''
   $('chunkGrid').hidden=true;$('chunkLocation').textContent='';$('chunkData').textContent=''
  }
  try{
   check()
   const rect=rectangle(),b=bounds(false)
   align.disabled=protect.disabled=false
   $('chunkRange').textContent='对应方块　X '+b.minX+' … '+b.maxX+'　Z '+b.minZ+' … '+b.maxZ
   status.textContent=plan?'正在计算磁盘空间并核对删除范围…':'正在读取区块索引…'
   timer=window.setTimeout(async()=>{
    if(!active()||id!==revision)return
    try{
     const report=await invoke<ChunkReport>('manageChunks',{serial:w.serial,rect,zones,action:plan?'preview':'inspect',mode:mode()})
     if(!active()||id!==revision)return
     check();show(report,plan,rect)
    }catch(e){
     if(!active()||id!==revision)return
     status.textContent='';$('dialogError').textContent=errorText(e)
     preview.disabled=!plan
    }
   },plan?0:150)
  }catch(e){
   align.disabled=protect.disabled=true
   $('dialogError').textContent=errorText(e)
  }
 }
 function watchCopy(){
  const panel=document.createElement('div')
  panel.id='chunkCopyProgress'
  panel.hidden=true
  panel.innerHTML='<progress aria-label="生成副本进度"></progress><button id="chunkCancelCopy" class="bordered">取消生成副本</button>'
  status.after(panel)
  const bar=panel.querySelector('progress')!,cancel=$<HTMLButtonElement>('chunkCancelCopy')
  let checking=false
  cancel.onclick=async()=>{
   cancel.disabled=true
   status.textContent='已请求取消，正在等待处理结果…'
   try{await invoke('manageChunks',{action:'cancel',serial:w.serial})}
   catch(e){
    if(!panel.isConnected)return
    cancel.disabled=false
    $('dialogError').textContent=errorText(e)
   }
  }
  const poll=window.setInterval(async()=>{
   if(checking||cancel.disabled)return
   checking=true
   try{
    const progress=await invoke<{done:number,total:number}|null>('manageChunks',{action:'progress',serial:w.serial})
    if(!panel.isConnected||cancel.disabled)return
    panel.hidden=!progress
    if(!progress)return
    const {done,total}=progress
    if(!total){
     bar.removeAttribute('value')
     status.textContent='正在复核存档和剩余空间…'
    }else{
     bar.max=total;bar.value=done
     status.textContent='正在生成副本　'+bytes(done)+' / '+bytes(total)+'　'+Math.floor(bar.position*100)+'%'
    }
   }catch{
    // Only the original write call can report the outcome.
   }finally{checking=false}
  },500)
  return ()=>{clearInterval(poll);panel.remove()}
 }
 async function write(plan:ChunkReport){
  if(values()!==lastInput){query();return}
  const prevent=(e:Event)=>e.preventDefault()
  const frozen=modal.querySelectorAll<HTMLInputElement>('button:enabled,input:enabled,select:enabled')
  const estimate=status.textContent
  frozen.forEach(el=>el.disabled=true)
  modal.addEventListener('cancel',prevent)
  controls.busy(true)
  let stopCopy:(()=>void)|undefined
  try{
   check()
   $('dialogError').textContent=''
   status.textContent='等待目录选择或区块处理完成，请勿关闭应用或启动世界…'
   if(plan.mode==='copy')stopCopy=watchCopy()
   const result=await invoke<Result|null>('manageChunks',{action:'delete',serial:w.serial,confirm:plan.confirm})
   if(!result){status.textContent=estimate;return}
   if(result.world)controls.updated(result.world)
   const local=plan.mode==='in_place'
   dialog(local?'原存档已更新':'已生成存档副本','<div id="chunkDone"><p>已删除 '+(result.report.deleted??plan.affected)+' 个区块。'+
    (local?'可使用区域备份恢复。':'当前仍关联原存档。')+'</p><div class="sub">'+(local?'备份位置':'副本位置')+'</div>'+
    '<div class="code">'+esc(result.path)+'</div></div><div class="actions">'+btn('close','','完成','','primary')+'</div>')
  }catch(e){
   status.textContent='';$('dialogError').textContent=errorText(e)
   remove.hidden=true;preview.hidden=false;preview.disabled=false
  }finally{
   stopCopy?.()
   controls.busy(false)
   modal.removeEventListener('cancel',prevent)
   frozen.forEach(el=>el.disabled=false)
  }
 }
 $('chunkSingle').onclick=()=>{get('maxCx').value=get('minCx').value;get('maxCz').value=get('minCz').value;query()}
 root.oninput=()=>query()
 root.onchange=()=>{if(values()!==lastInput)query()}
 preview.onclick=()=>query(true)
 query()
}
