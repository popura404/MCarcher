import {positionAt,chainage,sectionWidth} from '../../engine/graded.ts'
import type {BandKind} from '../../engine/road-types.ts'
import {$} from '../api'
import {limit,type Road,type Point} from '../model'
import {canvasContext,visible} from './map'
import {bands,previewRoads,structures,type State} from './state'

const tint:Record<BandKind,string>={
 sidewalk:'#92a3b8',shoulder:'#8893a4',median:'#628575',lane:'#486379',shared:'#53778c',
 green:'#598264',cycle:'#3b858b',path:'#956fb1'
}
export function activeRoad(s:State){
 const roads=previewRoads(s).filter(r=>visible(s,r))
 return roads.find(r=>r.id===s.focus)??roads.find(r=>r.id===s.draft.id)??roads.find(r=>!!r.network)??roads[0]
}
export function diagram(s:State,jump:(p:Point)=>void){
 const el=$<HTMLCanvasElement>('rnSection'),label=$('rnStation'),slider=$<HTMLInputElement>('rnRange')
 const {w,h,g}=canvasContext(el)
 g.textAlign='start';el.onclick=null;el.title=''
 const r=activeRoad(s)
 if(!r||w<10){
  slider.disabled=true
  label.textContent='放置道路或试算后查看剖面'
  return
 }
 const d=chainage(r)
 s.station=limit(s.station,0,Math.ceil(d))
 slider.disabled=false;slider.max=String(Math.ceil(d));slider.value=String(s.station)
 const n=r.network,profiles=s.review?.profile.filter(q=>q.roadId===r.id)??[]
 const at=positionAt(r,s.station)
 const mark=profiles.find(q=>Math.round(q.along)===s.station)
 const span=n?.spans.find(v=>v.from<=s.station&&v.to>s.station)
 const sections=span?.section??n?.section
 const kind=structures[mark?.kind??span?.kind??'ground'],height=span?.clearance??r.clearance??0
 const info=mark?' · 挖 '+mark.cut+' 填 '+mark.fill+' · '+(mark.support??'支撑待查'):''
 label.textContent=(n?.grade??'未分级')+'　'+s.station+' / '+Math.round(d)+' 格 · '+kind+' Y'+Math.round(at.y)+' · 净空 '+(mark?.clearance??height)+info
 label.title=label.textContent
 g.font='12px "Segoe UI","Microsoft YaHei"'
 if(!s.profile&&sections){
  const width=sectionWidth(sections),step=Math.min(52,(w-32)/width)
  const left=(w-width*step)/2
  let x=left
  for(const band of sections){
   const size=step*band.width,top=h-34
   g.fillStyle=tint[band.kind];g.fillRect(x,top,Math.max(1,size-1),22)
   g.fillStyle='#f3f8ff';g.textAlign='center'
   const name=bands[band.kind],c=x+size/2
   if(size>g.measureText(name).width+2)g.fillText(name,c,top-8)
   if(size>=10)g.fillText(String(band.width),c,top+16)
   if(size>18&&['lane','shared','path','cycle'].includes(band.kind)){
    const direction=n?.direction!=='both'?n?.direction:band.direction
    g.fillStyle='#a6c7eb';g.fillText(direction==='forward'?'→':direction==='reverse'?'←':'↔',c,16)
   }
   x+=size
  }
  el.onclick=null
  el.title=sections.map(v=>bands[v.kind]+' '+v.width+' 格 · '+(v.material??span?.material??(v.kind==='sidewalk'?r.sidewalkMaterial:r.material))).join('\n')
  return
 }
 if(!d)return
 const count=Math.min(2048,Math.ceil(d))
 const samples=Array.from({length:count+1},(_,i)=>{
  const along=i*d/count
  return {along,...positionAt(r,along)}
 })
 const levels=[...samples.map(v=>v.y),...profiles.flatMap(p=>[p.ground??p.y,p.water??p.y,p.y+Math.min(24,p.clearance)])]
 const hi=Math.ceil(Math.max(...levels))+1,lo=Math.floor(Math.min(...levels))-1
 const X=(a:number)=>32+(w-46)*a/d,Y=(y:number)=>8+(h-16)*(hi-y)/(hi-lo)
 g.fillStyle='#9caebd';g.fillText(String(hi),4,14);g.fillText(String(lo),4,h-5)
 function path(data:{along:number}[],col:string,width:number,level:(i:number)=>number|null){
  g.lineWidth=width;g.strokeStyle=col;g.beginPath()
  let moved=false
  for(let i=0;i<data.length;i++){
   const y=level(i)
   if(y===null){moved=false;continue}
   if(!moved)g.moveTo(X(data[i].along),Y(y))
   else g.lineTo(X(data[i].along),Y(y))
   moved=true
  }
  g.stroke()
 }
 path(profiles,'#74b990',2,i=>profiles[i].ground)
 path(profiles,'#66bbef',2,i=>profiles[i].water)
 path(samples,'#ffc77c',2,i=>samples[i].y)
 g.setLineDash([4,3])
 path(profiles,'#98a4b8',1,i=>profiles[i].y+Math.min(24,profiles[i].clearance))
 g.setLineDash([]);g.fillStyle='#ffefd7';g.fillRect(X(s.station),3,1,h-6)
 el.title='橙色路面 · 绿色地面 · 蓝色水面 · 虚线净空上缘。点击定位里程'
 el.onclick=e=>{
  s.station=limit(Math.round((e.offsetX-32)/(w-46)*d),0,Math.ceil(d))
  const t=positionAt(r,s.station)
  jump({x:Math.round(t.x),y:Math.round(t.y),z:Math.round(t.z)})
  diagram(s,jump)
 }
}
