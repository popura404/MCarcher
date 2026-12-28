import {gradedCells,positionAt,chainage} from '../../engine/graded.ts'
import {projectOn} from '../../engine/graded-geometry.ts'
import {$} from '../api'
import {bounds,hit,limit,touches,type Road,type Point,type Bounds} from '../model'
import {checkArea} from '../terrain/archive'
import {nearestJoin} from '../network'
import type {TerrainRaster} from '../terrain/inspect'
import {tile} from '../terrain-ui/map'
import {pins} from './actions'
import {gradeColors,previewRoads,xyz,type State} from './state'
const color=(r:Road)=>r.network?gradeColors[r.network.grade]:'#acb6c1'
const loc=(c:Point)=>({x:Math.round(c.x),z:Math.round(c.z),y:Math.round(c.y)})

export function canvasContext(el:HTMLCanvasElement){
 const w=el.clientWidth,h=el.clientHeight,d=devicePixelRatio||1
 if(el.width!==Math.round(w*d)||el.height!==Math.round(h*d)){
  el.width=Math.round(w*d);el.height=Math.round(h*d)
 }
 const g=el.getContext('2d')!
 g.setTransform(d,0,0,d,0,0);g.clearRect(0,0,w,h)
 return {g,w,h}
}
function atlas(list:Road[],a:Bounds){
 const el=document.createElement('canvas')
 el.width=a.maxX-a.minX+1;el.height=a.maxZ-a.minZ+1
 const g=el.getContext('2d')!,colors=new Map(list.map(r=>[r.id,color(r)]))
 const cells=gradedCells(list,a).sort((u,v)=>u.y-v.y)
 for(const c of cells){
  const col=colors.get(c.roadId)!
  g.fillStyle=c.crossing?'#fff1c4':c.lamp?'#f7ecb2':c.kind==='green'?'#64a377':
   c.kind==='median'?'#354533':c.kind==='sidewalk'?'#b3bfca':c.kind==='cycle'?'#628da5':
   c.kind==='shoulder'?'#af8157':c.structure==='tunnel'?'#61708a':col
  g.fillRect(c.x-a.minX,c.z-a.minZ,1,1)
 }
 return el
}
type Hooks={place:(p:Point,i:number,done:boolean)=>void,select:(r:Road)=>void,diagram:()=>void,blocked:()=>boolean}
export const visible=(s:State,r:Road)=>(!s.grade||s.grade===(r.network?.grade??'old'))&&
 (s.layer===''||String(r.network?.layer??0)===s.layer)
export function roadMap(s:State,callbacks:Hooks){
 const canvas=$<HTMLCanvasElement>('rnMap'),hover=$('rnPosition')
 let fitted=true,cx=0,cz=0,scale=1,marker:Point|undefined,selection=0
 let terrain:HTMLCanvasElement|undefined,roads:Road[]=[],roadSheet:HTMLCanvasElement|undefined
 let gesture:{x:number,z:number,cx:number,cz:number,i:number,pan:boolean,moved:boolean}|undefined
 const sx=(x:number)=>canvas.clientWidth/2+(x-cx)*scale
 const sy=(z:number)=>canvas.clientHeight/2+(z-cz)*scale
 const near=(p:Point,x:number,z:number)=>Math.hypot(sx(p.x)-x,sy(p.z)-z)
 const point=(x:number,z:number,y=s.base)=>({x:Math.round(cx+(x-canvas.clientWidth/2)/scale),z:Math.round(cz+(z-canvas.clientHeight/2)/scale),y})
 function rect(b:Bounds){
  return [sx(b.minX-.5),sy(b.minZ-.5),(b.maxX-b.minX+1)*scale,(b.maxZ-b.minZ+1)*scale] as const
 }
 function draw(){
  const {g,w,h}=canvasContext(canvas),a=s.area,review=s.review
  try{checkArea(a)}catch{return}
  g.lineJoin=g.lineCap='round'
  g.fillStyle='#17212a';g.fillRect(...rect(a));g.imageSmoothingEnabled=false
  if(terrain){
   g.globalAlpha=.49;g.drawImage(terrain,...rect(a));g.globalAlpha=1
  }
  g.lineWidth=1;g.strokeStyle='#7294b425';g.beginPath()
  const step=scale<1?64:scale<2?32:16
  for(let x=Math.ceil(a.minX/step)*step;x<=a.maxX;x+=step){
   g.moveTo(sx(x-.5),sy(a.minZ-.5));g.lineTo(sx(x-.5),sy(a.maxZ+.5))
  }
  for(let z=Math.ceil(a.minZ/step)*step;z<=a.maxZ;z+=step){
   g.moveTo(sx(a.minX-.5),sy(z-.5));g.lineTo(sx(a.maxX+.5),sy(z-.5))
  }
  g.stroke();g.strokeStyle='#8292a54a';g.strokeRect(...rect(a))
  for(const o of s.project.objects)if(!o.hidden&&(o.kind==='building'||o.kind==='prefab')){
   const b=bounds(o)
   if(!touches(b,a))continue
   g.fillStyle=o.locked?'#8d879b':'#768797';g.fillRect(...rect(b))
   g.strokeStyle='#b1bdcd';g.strokeRect(...rect(b))
  }
  for(const z of [...s.project.zones,...s.limits?.noBuild??[]]){
   g.strokeStyle='#ef9d84';g.strokeRect(...rect(z));g.fillStyle='#ef8e7640';g.fillRect(...rect(z))
  }
  function path(points:Point[],col:string,width:number){
   if(!points.length)return
   g.strokeStyle=col;g.lineWidth=Math.max(1,width);g.beginPath()
   for(const p of points)g.lineTo(sx(p.x),sy(p.z))
   g.stroke()
  }
  function dot(p:Point,col:string,r=4){
   g.beginPath();g.arc(sx(p.x),sy(p.z),r,0,Math.PI*2)
   g.strokeStyle='#101923';g.lineWidth=2;g.fillStyle=col;g.fill();g.stroke()
  }
  function text(p:Point,name:string,col='#e7efff',x=6,y=-7){
   const u=sx(p.x)+x,v=sy(p.z)+y
   g.lineWidth=3;g.strokeStyle='#16202c';g.strokeText(name,u,v)
   g.fillStyle=col;g.fillText(name,u,v)
  }
  g.font='600 12px "Segoe UI","Microsoft YaHei"'
  for(const road of roads){
   const active=road.id===s.focus||road.id===s.draft.id&&s.mode==='draw'||s.chosen.has(road.id)
   path(road.points,active?'#ebf4ff':'#121c29',(road.width+2*road.sidewalk)*scale+(active?4:2))
  }
  if(roadSheet)g.drawImage(roadSheet,...rect(a))
  else for(const road of roads)path(road.points,color(road),(road.width+2*road.sidewalk)*scale)
  for(const r of roads){
   const n=r.network
   if(r.markings){g.setLineDash([5,6]);path(r.points,'#18293c99',1);g.setLineDash([])}
   if(!n)continue
   for(const c of n.crossings){dot(c,'#fff0b5',3)}
   if(roads.length<40||s.focus===r.id){
    const p=positionAt(r,chainage(r)*.28)
    text(p,n.grade+(n.direction==='both'?'':n.direction==='forward'?' →':' ←'),color(r),-7,-(r.width/2+1)*scale-6)
   }
  }
  const route=review?.routes[s.highlight]
  if(route){path(route.path,'#173427',5);path(route.path,'#94ffc4',3)}
  for(const node of review?.graph.nodes??[])if(node.roads.some(id=>roads.some(r=>id===r.id))){
   dot(node,node.roads.length>1?'#f9fbff':'#bbd4ec',node.roads.length>1?4:2.5)
  }
  for(const issue of review?.issues??[])dot(issue.point,issue.level==='error'?'#ff7e71':'#ffcc79',5)
  const controls=pins(s)
  if(s.mode==='draw'&&!s.review){
   g.setLineDash([3,6]);path(controls,'#f5f9ff9e',1.6);g.setLineDash([])
  }
  controls.forEach((p,i)=>{
   const name=s.mode==='auto'?(i<s.auto.connections.length?'接点 '+(i+1):
    ({freight:'厂门',park:'公园',home:'住宅',village:'乡间'})[s.auto.targets![i-s.auto.connections.length].kind]):
    s.mode==='draw'?'P'+(i+1):i?'终点':'起点'
   dot(p,i===s.node?'#ffd272':'#f1f7ff',5.5);text(p,name)
  })
  if(marker){
   g.strokeStyle='#ffe9b3';g.lineWidth=2;g.beginPath();g.arc(sx(marker.x),sy(marker.z),10,0,2*Math.PI);g.stroke()
   text(marker,xyz(marker),'#fff2ce',14,5)
  }
  g.fillStyle='#e0e7f0'
  const bar=[1,2,5,10,20,50,100,200].filter(n=>n*scale<88).at(-1)??1
  g.fillRect(14,h-14,bar*scale,2);g.fillText(bar+' 格',14,h-20)
  g.fillText('N ↑',w-35,21)
 }
 function update(fast=false){
  const next=previewRoads(s).filter(r=>visible(s,r))
  roads=next
  roadSheet=undefined
  if(!fast&&roads.length){
   const {minX,maxX,minZ,maxZ}=s.area
   if(maxX>=minX&&maxZ>=minZ&&maxX-minX<1024&&maxZ-minZ<1024&&
     (maxX-minX+1)*(maxZ-minZ+1)<=393216)roadSheet=atlas(roads,s.area)
  }
  draw()
 }
 function fit(){
  fitted=true
  const a=s.area
  cx=(a.minX+a.maxX)/2;cz=(a.minZ+a.maxZ)/2
  scale=limit(Math.min((canvas.clientWidth-32)/(a.maxX-a.minX+1),(canvas.clientHeight-32)/(a.maxZ-a.minZ+1)),.12,42)
  marker=undefined;draw()
 }
 function locate(p:Point,zoom=true){
  marker=p
  if(zoom){fitted=false;cx=p.x;cz=p.z;scale=Math.max(scale,5)}
  draw()
 }
 canvas.oncontextmenu=e=>e.preventDefault()
 canvas.onwheel=e=>{
  e.preventDefault()
  fitted=false
  const at=point(e.offsetX,e.offsetY)
  scale=limit(scale*Math.exp(-e.deltaY*.0015),.1,64)
  cx=at.x-(e.offsetX-canvas.clientWidth/2)/scale
  cz=at.z-(e.offsetY-canvas.clientHeight/2)/scale
  draw()
 }
 canvas.onpointerdown=e=>{
  canvas.setPointerCapture(e.pointerId)
  const x=e.offsetX,z=e.offsetY,i=pins(s).findIndex(p=>near(p,x,z)<11)
  gesture={x,z,cx,cz,i,pan:!!e.button||e.shiftKey||callbacks.blocked(),moved:false}
 }
 function cursor(e:PointerEvent){
  const before=pins(s)[gesture?.i??-1],p=point(e.offsetX,e.offsetY,before?.y)
  if(!e.altKey&&s.mode==='draw'&&!s.tool){
   const layer=s.draft.options?.layer??0
   const snap=nearestJoin(roads.filter(r=>(r.network?.layer??0)===layer),p,Math.min(6,10/scale),s.draft.id)
   if(snap&&snap.point.y===p.y)return {...snap.point}
  }
  return p
 }
 canvas.onpointermove=e=>{
  const d=gesture,p=cursor(e)
  hover.textContent='X '+p.x+'　Y '+p.y+'　Z '+p.z
  if(!d)return
  d.moved||=Math.hypot(d.x-e.offsetX,d.z-e.offsetY)>2
  if(!d.moved)return
  if(d.pan||d.i<0){
   fitted=false;cx=d.cx+(d.x-e.offsetX)/scale;cz=d.cz+(d.z-e.offsetY)/scale;draw()
  }else callbacks.place(p,d.i,false)
 }
 canvas.onpointerup=e=>{
  const d=gesture,p=cursor(e)
  gesture=undefined
  if(!d||d.pan||d.moved&&d.i<0||callbacks.blocked())return
  if(s.mode==='batch'||s.mode==='inspect'&&!s.route||s.mode==='review'){
   const options=roads.map(r=>({r,d:projectOn(r,p)})).filter(({r,d})=>
    near(positionAt(r,d),e.offsetX,e.offsetY)<Math.max(8,(r.width/2+r.sidewalk+1)*scale))
   if(options.length){
    const {r,d}=options[selection++%options.length]
    s.station=Math.round(d);s.focus=r.id;marker=coordinate(r,d)
    callbacks.select(r)
   }
   return
  }
  if(!d.moved&&d.i>=0&&!s.tool){
   if(s.mode==='draw')s.node=d.i
   callbacks.place(pins(s)[d.i],d.i,true)
  }else if(hit(s.area,p.x,p.z))callbacks.place(p,d.i,true)
 }
 canvas.onpointercancel=()=>{gesture=undefined;update()}
 const resize=new ResizeObserver(()=>{if(fitted)fit();else draw();callbacks.diagram()})
 resize.observe(canvas)
 function coordinate(r:Road,d:number){return loc(positionAt(r,d))}
 return {fit,locate,update,draw,terrain(r?:TerrainRaster){terrain=r?tile(r,'relief').el:undefined;draw()},
  close(){resize.disconnect()}}
}
