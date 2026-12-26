import {analyzeRoad,type RoadProfile} from './profile'
import type {Viewport} from './viewport'
import {readChunks,$,escapeHtml as esc} from './api'
import {key,type Road} from './model'
import {dialog,modal,field,select,get,fail} from './ui'

export async function sampleSurface(vp:Viewport,points:{x:number,z:number}[],alive=()=>true){
 const w=vp.world
 const result:(number|null)[]=points.map(p=>vp.at(p.x,p.z)??null)
 if(!w)return result
 const ask=new Map<string,number[]>()
 points.forEach(({x,z},i)=>{
  if(result[i]!==null)return
  const id=key(x>>4,z>>4)
  if(!ask.has(id))ask.set(id,[])
  ask.get(id)!.push(i)
 })
 const chunks=[...ask.keys()]
 for(let n=0;n<chunks.length;n+=32){
  if(!alive()||vp.world!==w)throw Error('采样已取消')
  const batch=chunks.slice(n,n+32)
  const data=await readChunks(w,batch.map(s=>s.split(',').map(Number)),false)
  data.forEach((c,j)=>{
   if(!c||'error'in c||c.partial)return
   for(const i of ask.get(batch[j])!){
    const {x,z}=points[i]
    const y=c.heights[(z&15)*16+(x&15)]
    if(y>=w.minY)result[i]=y
   }
  })
 }
 return result
}
function graph(r:RoadProfile){
 const samples=r.samples
 const values=samples.flatMap(p=>[p.current,p.ground??p.current,p.suggested])
 const min=Math.min(...values)-1,max=Math.max(...values)+1
 const W=560,H=200,ox=45,oy=15,bottom=170
 const x=(d:number)=>ox+d/Math.max(1,r.length)*(W-ox-18)
 const y=(e:number)=>oy+(max-e)/(max-min)*(bottom-oy)
 const color={ground:'#8fc7ff',current:'#ffbf57',suggested:'#68e8c4'}
 let parts=''
 const grid=Math.max(1,Math.ceil((max-min)/5))
 for(let n=min;n<=max;n+=grid)parts+='<path d="M'+ox+' '+y(n)+'H'+(W-15)+'" stroke="#35454c"/><text x="36" y="'+(y(n)+4)+'" text-anchor="end">'+n+'</text>'
 for(let i=0;i<=4;i++){
  const d=i*r.length/4
  parts+='<text x="'+x(d)+'" text-anchor="middle" y="191">'+Math.round(d)+'</text>'
 }
 for(const k of ['ground','current','suggested'] as const){
  let d='',start=true
  for(const p of samples){
   const h=p[k]
   if(h===null){start=true;continue}
   d+=(start?'M':'L')+x(p.distance).toFixed(2)+' '+y(h).toFixed(2);start=false
  }
  const width=k==='ground'?5:k==='current'?3:2
  parts+='<path d="'+d+'" stroke="'+color[k]+'" fill="none" stroke-width="'+width+'" stroke-linejoin="round" '+(k==='suggested'?'stroke-dasharray="7 3"':'')+'/>'
 }
 return '<svg class="gradeChart" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="沿道路的地面和标高，横轴为水平里程，纵轴为世界高度">'+parts+'</svg>'+
 '<div class="gradeKeys"><span style="color:'+color.ground+'">地面</span><span style="color:'+color.current+'">当前路面</span><span style="color:'+color.suggested+'">建议标高（虚线）</span></div>'
}
export function showGrade(vp:Viewport,road:Road,apply:(o:Road)=>void){
 let r:RoadProfile|undefined,revision=0
 const cache=new Map<string,number|null>()
 dialog('道路纵断面',field('坡度上限',select('slope',8,{4:'每 4 格升 1 格',6:'每 6 格升 1 格',8:'每 8 格升 1 格',12:'每 12 格升 1 格',16:'每 16 格升 1 格'}))+'<p class="sub">'+esc(road.name)+' · 横轴为水平里程，纵轴为方块 Y</p><div id="profile"></div>','采用建议标高',()=>{
  if(!r?.canApply)return false
  apply({...road,points:r.points})
 })
 const button=modal.querySelector<HTMLButtonElement>('[data-do=accept]')!
 const host=$('profile')
 const compute=async()=>{
  const id=++revision
  const alive=()=>host.isConnected&&modal.open&&revision===id
  button.disabled=true
  $('dialogError').textContent=''
  host.innerHTML='<p>正在沿路采样地形…</p>'
  try{
   const result=await analyzeRoad(road,async a=>{
    const requests=a.filter(p=>!cache.has(key(p.x,p.z)))
    const values=await sampleSurface(vp,requests,alive)
    requests.forEach((p,i)=>cache.set(key(p.x,p.z),values[i]))
    return a.map(q=>cache.get(key(q.x,q.z))??null)
   },1/Number(get('slope').value))
   if(!alive())return
   r=result
   const gaps=r.samples.some(s=>s.ground!==null&&s.suggested-s.ground>(road.foundation??0))
   host.innerHTML=graph(r)+'<p>共 '+Math.round(r.length)+' 格 · '+r.samples.length+' 个样点 · 建议保留 '+r.points.length+' 个节点</p>'+
    '<p>建议方案最大挖深 '+r.maxCut+' 格，最大填高 '+r.maxFill+' 格，最大坡度 '+(r.peakSlope*100).toFixed(1)+'%。</p>'+
    r.warnings.map(s=>'<p class="warn">'+esc(s)+'</p>').join('')+
    '<p class="sub">只更新本路的节点高度和采样点。地面含树冠和屋顶，实际净空、路基和接入其他路口的高度需另行复核。</p>'+
    (gaps?'<p class="warn">现有路基厚度不足以填满部分路段，下方会留空。</p>':'')
   button.disabled=!r.canApply
  }catch(e){if(alive()){host.textContent='';fail(e)}}
 }
 get('slope').onchange=compute
 void compute()
}
