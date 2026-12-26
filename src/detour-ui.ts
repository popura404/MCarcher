import {bounds,limit,valid,type Bounds,type Project,type Road,type Point} from './model'
import {roadRadius} from '../engine/model.ts'
import {dialog,field,number,pair,get,modal} from './ui'
import {$,escapeHtml as esc} from './api'

function map(road:Road,points:Point[],obstacles:Bounds[],zones:number){
 const W=560,H=250,r=roadRadius(road)
 let xmin=Infinity,xmax=-Infinity,zmin=Infinity,zmax=-Infinity
 for(const {x,z} of points){
  xmin=Math.min(xmin,x);xmax=Math.max(xmax,x);zmin=Math.min(zmin,z);zmax=Math.max(zmax,z)
 }
 const gutter=r+8
 const k=Math.min((W-80)/(xmax-xmin+2*gutter),(H-34)/(zmax-zmin+2*gutter))
 const x=(a:number)=>W/2+(a-(xmin+xmax)/2)*k
 const y=(a:number)=>H/2+(a-(zmin+zmax)/2)*k
 const line=points.map(p=>x(p.x)+','+y(p.z))
 const marks=obstacles.map((b,i)=>{
  const left=x(b.minX-.5),top=y(b.minZ-.5),right=x(b.maxX+.5),bottom=y(b.maxZ+.5)
  if(left>W||top>H||right<0||bottom<0)return ''
  return '<rect x="'+left+'" y="'+top+'" width="'+(right-left)+'" height="'+(bottom-top)+'" fill="'+(i<zones?'#ff907f':'#8fc7ff')+'" fill-opacity=".38" stroke="'+(i<zones?'#ff907f':'#8fc7ff')+'"/>'
 }).join('')
 return '<svg class="gradeChart" viewBox="0 0 560 250" role="img" aria-label="道路平面绕行预览，北朝上">'+marks+
  '<polyline fill="none" stroke="#68e8c4" stroke-opacity=".18" stroke-width="'+Math.max(3,k*r*2)+'" stroke-linejoin="round" stroke-linecap="round" points="'+line.join(' ')+'"/>'+
  '<polyline fill="none" stroke="#ffbf57" stroke-width="2" stroke-dasharray="5 4" points="'+line[0]+' '+line.at(-1)+'"/>'+
  (points.length>2?'<polyline fill="none" stroke="#68e8c4" stroke-width="2" points="'+line.join(' ')+'"/>':'')+
  points.map(({x:a,z:b},i)=>'<circle cx="'+x(a)+'" cy="'+y(b)+'" r="'+(!i||i===points.length-1?4:3)+'" fill="#e9fff9"/>').join('')+
  '<text x="16" y="21">↑ 北</text></svg>'+
  '<div class="gradeKeys"><span style="color:#ffbf57">原路段</span><span style="color:#68e8c4">绕行</span><span style="color:#8fc7ff">建筑与投影</span><span style="color:#ff907f">保护区</span></div>'
}
export function showDetour(road:Road,node:number,p:Project,apply:(r:Road,index:number)=>void){
 const obstacles:Bounds[]=[...p.zones]
 for(const o of p.objects)if(!o.hidden&&(o.kind==='building'||o.kind==='prefab'))obstacles.push(bounds(o))
 const n=road.points.length-1
 let next:Road|undefined,worker:Worker|undefined,index=0,timer=0
 dialog('路段绕行','<p>'+esc(road.name)+' · 保留两端及相连路口，插入可微调的转折点。</p>'+
  pair(field('第几段',number('segment',limit(node+1,1,n),1,n)),field('路外留空',number('gap',1,0,32)))+
  '<div id="detourPlan" aria-live="polite"></div>'+
  '<p>平面绕行会避开可见建筑、投影和保护区的占地。旧存档建筑需先框选保护。路线按里程过渡标高，请再检查纵断面与通行净空。</p>',
  '采用绕行',()=>{if(!next)return false;apply(next,index+1)})
 const el=$('detourPlan'),button=modal.querySelector<HTMLButtonElement>('[data-do=accept]')!
 function stop(){clearTimeout(timer);worker?.terminate();worker=undefined}
 modal.addEventListener('close',stop,{once:true})
 function preview(){
  stop()
  next=undefined;button.disabled=true
  const segment=get('segment'),space=get('gap')
  if(!segment.checkValidity()||!space.checkValidity()||!Number.isInteger(segment.valueAsNumber)||!Number.isInteger(space.valueAsNumber)){
   el.textContent='请选择 1 到 '+n+' 的路段编号，路外留空为 0 到 32 格。';return
  }
  index=segment.valueAsNumber-1
  const gap=space.valueAsNumber
  const a=road.points[index],b=road.points[index+1],original=[a,b]
  const info='P'+(index+1)+' → P'+(index+2)
  el.innerHTML=map(road,original,obstacles,p.zones.length)+'<p>'+info+' · 正在计算…</p>'
  timer=window.setTimeout(()=>{
   if(!el.isConnected||!modal.open)return
   const thread=worker=new Worker('detour-worker.js')
   const fail=(s:string)=>{
    if(thread!==worker||!el.isConnected)return
    stop()
    el.innerHTML=map(road,original,obstacles,p.zones.length)+'<p class="warn">'+esc(s)+'</p>'
   }
   thread.onerror=e=>fail(e.message)
   thread.onmessage=({data})=>{
    if(thread!==worker||!el.isConnected)return
    if(data.error){fail(data.error);return}
    const points:Point[]=data.points
    if(points.length<3){
     el.innerHTML=map(road,original,obstacles,p.zones.length)+'<p>'+info+' · 原路段已满足留空要求，无需绕行。</p>'
     stop();return
    }
    try{
     const route={...road,points:[...road.points.slice(0,index),...points,...road.points.slice(index+2)]}
     valid(route)
     const len=points.reduce((d,p,i)=>i?d+Math.hypot(p.x-points[i-1].x,p.z-points[i-1].z):0,0)
     const extra=Math.max(0,Math.round(len-Math.hypot(a.x-b.x,a.z-b.z)))
     el.innerHTML=map(road,points,obstacles,p.zones.length)+'<p>'+info+' · 新增 '+(points.length-2)+' 个路点，绕行后约 '+Math.round(len)+' 格，增加 '+extra+' 格。</p>'
     next=route;button.disabled=false
     stop()
    }catch(e){fail((e as Error).message)}
   }
   thread.postMessage({road,index,obstacles,gap})
  },110)
 }
 get('segment').oninput=get('gap').oninput=preview
 preview()
}
