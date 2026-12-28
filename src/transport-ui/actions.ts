import {preset,chainage} from '../../engine/graded.ts'
import {portAt,projectOn} from '../../engine/graded-geometry.ts'
import type {RoadGrade} from '../../engine/road-types.ts'
import {districtEntries} from '../district-audit'
import {center,hit,limit,uid,type Point} from '../model'
import {listStyles} from '../styles/presets'
import {localRoads,suggest,type State,type Mode} from './state'

function readyOptions(s:State){
 const o=s.draft.options!,r=suggest(s)
 const old=s.project.objects.find(v=>v.id===s.draft.id)
 const n=r?.network??(old?.kind==='road'?old.network:undefined)
 o.section??=structuredClone(n?.section??preset(s.draft.grade).section)
 o.spans??=structuredClone(n?.spans??[])
 o.crossings??=structuredClone(n?.crossings??[])
 o.turns??=structuredClone(n?.turns??[])
 if(!['roundabout','circle','loop'].includes(o.shape??'')){
  s.draft.ends??=['open','open']
  s.draft.endLayers??=[o.layer??0,o.layer??0]
 }
 return o
}
const dive=(o:any,path:string)=>path.split('.').reduce((a,k)=>a[k],o)
function set(o:any,path:string,value:unknown){
 const fields=path.split('.'),key=fields.pop()!
 const parent=fields.reduce((a,k)=>a[k],o)
 if(value===undefined||value==='')delete parent[key]
 else parent[key]=value
}
export function change(s:State,k:string,el:HTMLInputElement){
 const v=el.type==='checkbox'?el.checked:el.type==='number'?el.valueAsNumber:el.value
 const o=s.draft.options!
 if(el.type==='number'&&!el.checkValidity())throw Error('请填写有效的数值')
 if(k==='node'||k==='span'){s[k]=Number(v);return}
 if(k==='pick'){s.pick=String(v);return}
 if(k==='draft.grade'){
  const {name,shape,radius,layer}=o
  s.draft.grade=v as RoadGrade
  s.draft.options={name,shape,radius,layer}
  s.span=0
  return
 }
 if(k==='testRoute'){
  const c=center(s.area),open=localRoads(s.project,s.area)[0]
  s.route=v?{id:'check',mode:'vehicle',from:{...open?.points[0]??{...c,x:c.x-10,y:s.base}},
   to:{...open?.points.at(-1)??{...c,x:c.x+10,y:s.base}}}:undefined
  return
 }
 if(k.startsWith('enable.')){
  const g=k.slice(7) as RoadGrade
  if(v)s.auto.grades[g]={}
  else delete s.auto.grades[g]
  return
 }
 if(k.startsWith('choose.')){
  const r=localRoads(s.project,s.area)[Number(k.slice(7))]
  if(r.locked)throw Error('已锁定的道路不可更改')
  if(v)s.chosen.add(r.id)
  else s.chosen.delete(r.id)
  return
 }
 if(k.endsWith('.style')){
  const ref=listStyles(s.project).find(p=>p.id===v)
  set(s,k,ref?{id:ref.id,revision:ref.revision}:undefined);return
 }
 if(k==='ratio'){o.maxSlope=1/Number(v);return}
 if(k==='draft.options.connector'){o.connector=v?'ramp':undefined;return}
 if(k==='draft.options.layer'&&!['roundabout','circle','loop'].includes(o.shape??''))s.draft.endLayers=[Number(v),Number(v)]
 if(k==='draft.options.shape'){
  delete o.radius
  if(v==='roundabout')o.direction='forward'
  if(['roundabout','circle','loop'].includes(String(v))){
   delete s.draft.ends;delete s.draft.endLayers
  }else s.draft.ends??=['external','external']
 }
 if(/^draft\.(?:ends|endLayers|options\.(?:spans|turns|crossings|section))\./.test(k))readyOptions(s)
 set(s,k,v)
 if(/^draft\.controls\.\d+\.(x|z)$/.test(k)&&['roundabout','circle'].includes(o.shape??''))delete o.radius
 if(k.endsWith('.building')&&k.startsWith('auto.targets.')&&v){
  const b=s.project.objects.find(b=>b.id===v)
  if(b?.kind==='building'){
   const t=s.auto.targets![Number(k.split('.')[2])]
   Object.assign(t,districtEntries(b)[0].outside,{y:b.y})
  }
 }
 if(k==='draft.options.radius'&&['roundabout','circle'].includes(o.shape??'')){
  const [a,b]=s.draft.controls!
  if(a&&b){
   const angle=Math.atan2(b.z-a.z,b.x-a.x)
   b.x=a.x+Math.round(Math.cos(angle)*Number(v));b.z=a.z+Math.round(Math.sin(angle)*Number(v))
  }
 }
}

export function operate(s:State,command:string){
 const [cmd,key]=command.split(':'),i=Number(key),{controls:ps=[]}=s.draft
 const o=s.draft.options!
 s.tool=''
 if(cmd==='mode'){s.mode=key as Mode;s.tab='summary';s.highlight=-1;return}
 if(cmd==='clear'){s.node=0;ps.length=0;return}
 if(cmd==='erase'){ps.splice(s.node,1);s.node=Math.max(0,s.node-1);return}
 if(cmd==='reverse'){
  ps.reverse();s.draft.ends?.reverse();s.draft.endLayers?.reverse()
  s.node=Math.max(0,ps.length-1-s.node);return
 }
 if(cmd==='insert'){
  const i=limit(s.node,0,ps.length-2),a=ps[i],b=ps[i+1]
  if(!b)throw Error('请先放置两个点')
  ps.splice(i+1,0,{x:Math.round((a.x+b.x)/2),y:Math.round((a.y+b.y)/2),z:Math.round((a.z+b.z)/2)})
  s.node=i+1;return
 }
 if(cmd==='reset'){
  s.draft.options={name:o.name,shape:o.shape,radius:o.radius,layer:o.layer}
  s.draft.reset=true;s.span=0;return
 }
 if(cmd==='old'||cmd==='none'){
  s.chosen=new Set(cmd==='old'?localRoads(s.project,s.area).filter(r=>!r.network&&!r.locked).map(o=>o.id):[])
  return
 }
 if(cmd==='doors'){
  for(const b of s.project.objects)if(b.kind==='building'&&!b.hidden&&!s.auto.targets!.some(v=>v.building===b.id)){
   const q=districtEntries(b)[0].outside
   if(hit(s.area,q.x,q.z)&&b.y>=s.area.minY&&b.y<=s.area.maxY)
    s.auto.targets!.push({...q,y:b.y,kind:b.style==='warehouse'?'freight':'home',building:b.id})
  }
  return
 }
 if(cmd==='removeStart'){s.auto.connections.splice(i,1);return}
 if(cmd==='removeEnd'){s.auto.targets!.splice(i,1);return}
 if(cmd==='pin'){s.tool=key;return}
 if(cmd==='turn'||cmd==='turnAllow'||cmd==='cross'){
  if(cmd!=='cross'&&!s.pick)throw Error('请先选择要转入的道路')
  s.tool=cmd;return
 }
 readyOptions(s)
 if(cmd==='uncross'){o.crossings!.splice(i,1);return}
 if(cmd==='unturn'){o.turns!.splice(i,1);return}
 if(cmd==='band'){
  dive(s,key).push({kind:'green',width:1});return
 }
 if(cmd==='raise'||cmd==='drop'){
  const list=dive(s,key.slice(0,key.lastIndexOf('.'))),j=Number(key.slice(key.lastIndexOf('.')+1))
  if(cmd==='raise'){if(j>0)list.splice(j-1,0,...list.splice(j,1))}
  else list.splice(j,1)
  return
 }
 if(cmd==='spanAdd'){
  const r=suggest(s)
  if(!r)throw Error('请先检查控制点及已有分段')
  const start=o.spans!.at(-1)?.to??0
  if(start>=chainage(r))throw Error('请先缩短末段，留出后续里程')
  s.span=o.spans!.length;o.spans!.push({from:start,to:Math.ceil(chainage(r)),kind:'ground'});return
 }
 if(cmd==='spanDelete'){o.spans!.splice(s.span,1);s.span=Math.max(0,s.span-1);return}
 if(cmd==='override')o.spans![s.span].section=structuredClone(o.section)
 if(cmd==='inherit')delete o.spans![s.span].section
}

export function pins(s:State):Point[]{
 if(s.request)return []
 if(s.mode==='draw')return s.draft.controls!
 if(s.mode==='auto')return [...s.auto.connections,...s.auto.targets!]
 return s.route?[s.route.from,s.route.to]:[]
}
export function place(s:State,p:Point,index=-1){
 const o=s.draft.options!
 if(s.tool==='cross'||s.tool.startsWith('turn')){
  const r=suggest(s)
  if(!r)throw Error('请先设置道路控制点')
  const v=portAt(r,projectOn(r,p))
  const q={x:Math.round(v.x),y:Math.round(v.y),z:Math.round(v.z)}
  readyOptions(s)
  if(s.tool==='cross')o.crossings!.push({...q,id:uid(),width:3})
  else o.turns!.push({at:q,to:s.pick,allow:s.tool==='turnAllow'})
  s.tool=''
  return
 }
 if(index>=0){
  const list=pins(s),old=list[index]
  if(s.mode==='draw'){
   s.node=index
   if(o.shape==='circle'||o.shape==='roundabout'){
    if(!index&&list[1]){
     list[1].x+=p.x-old.x;list[1].z+=p.z-old.z
    }
    delete o.radius
   }
  }
  Object.assign(old,p)
  return
 }
 if(s.mode==='draw'){
  const ps=s.draft.controls!
  if(ps.length>=512)throw Error('每条路至多 512 个控制点')
  ps.push(p);s.node=ps.length-1
  return
 }
 if(s.mode==='auto'){
  if(['home','park','freight'].includes(s.tool)){
   if(s.auto.targets!.length>=128)throw Error('服务目标至多 128 个')
   s.auto.targets!.push({...p,kind:s.tool as 'home'|'park'|'freight'})
  }else{
   if(s.auto.connections.length>=8)throw Error('外部接点至多 8 个')
   s.auto.connections.push(p)
  }
 }
 if(s.mode==='inspect'&&s.route){
  const start=s.tool!=='to'
  s.route[start?'from':'to']=p
  s.tool=start?'to':'from'
 }
}
