import {AIR,generate,type Emit} from '../../engine/index.ts'
import {roadBudget,type SamplingContext} from '../agent-sample'
import {districtEntries} from '../district-audit'
import {bounds,hit,type Bounds,type Point} from '../model'
import {SceneIndex} from '../spatial'
import type {DistrictLot,DistrictSpec,RoadNetwork,Survey} from './types'

type Front=DistrictLot['front']
// u follows the street in increasing world coordinates. line is the last
// sidewalk cell. Positive distance from there always points INTO the lot.
export interface Row {
 front:Front
 alongX:boolean
 sign:number
 line:number
 from:number
 to:number
 y:number
 roadId:string
}
export function onRow(r:Row,u:number,d:number):Point{
 const v=r.line+d*r.sign
 return {x:r.alongX?u:v,y:r.y,z:r.alongX?v:u}
}
export const expand=(b:Bounds,r:number)=>({...b,minX:b.minX-r,maxX:b.maxX+r,minZ:b.minZ-r,maxZ:b.maxZ+r})
const PAVED=1,LAMP=2,ENTRANCE=4,SETBACK=8,GAP=16
export const pavement='路口或退距占用',occupied='楼距或既有通道不足'

/** Use the same merged pavement, intersections, lamp posts and even-width
 * offsets as the viewport. Disconnected and hidden roads consume space but
 * cannot supply a new frontage. Do not infer a path onto a deck overhead. */
export async function frontageGrid(ctx:SamplingContext,spec:DistrictSpec,survey:Survey,
 network:RoadNetwork,pause:()=>Promise<void>){
 const {area,setback,gap}=spec,box=expand(area,setback)
 const w=box.maxX-box.minX+1,d=box.maxZ-box.minZ+1
 const index=(x:number,z:number)=>(z-box.minZ)*w+x-box.minX
 const cells=new Uint8Array(w*d),owner=new Int32Array(w*d),elevation=new Int16Array(w*d)
 const streets=network.roads.map(s=>s.road)
 const connected=new Set(network.roads.flatMap(s=>[s.id,...s.dependsOn]))
 const old=ctx.index.query(box).filter(o=>o.kind==='road')
 const visible=[...old.filter(o=>!o.hidden),...streets]
 const names=visible.filter(o=>connected.has(o.id)&&(!o.network||o.network.pedestrians&&o.network.grade!=='L1')).map(o=>o.id)
 const number=new Map(names.map((id,i)=>[id,i+1]))
 const charge=roadBudget(128_000_000)
 let writes=0
 for(const list of [visible,old.filter(o=>o.hidden).map(o=>({...o,hidden:false}))]){
  if(!list.length)continue
  const roads=new SceneIndex(list)
  const emit:Emit=(x,y,z,state)=>{
   if(++writes>8_000_000)throw Error('临街道路过密，请缩小规划选区')
   if(state===AIR)return
   const i=index(x,z)
   if(owner[i]&&y>elevation[i]&&y<=elevation[i]+2)cells[i]|=LAMP
  }
  emit.roadSurface=({x,y,z,kind,roadId,cell})=>{
   const i=index(x,z)
   const walk=cell?['path','sidewalk','shared'].includes(cell.kind)&&!cell.lamp:kind==='sidewalk'
   if(cells[i]&PAVED&&survey.at(x,z).y===elevation[i]&&elevation[i]!==y) return
   owner[i]=walk&&(!(cells[i]&PAVED)||elevation[i]!==y)?number.get(roadId)??0:0
   elevation[i]=y
   cells[i]|=PAVED
  }
  for(let z=box.minZ;z<=box.maxZ;z+=64){
   await pause()
   for(let x=box.minX;x<=box.maxX;x+=64){
    const clip={minX:x,maxX:Math.min(x+63,box.maxX),minZ:z,maxZ:Math.min(z+63,box.maxZ),minY:-4096,maxY:4096}
    const local=roads.query(clip).filter(o=>o.kind==='road')
    if(!local.length)continue
    charge(local,clip)
    generate(local,emit,clip)
   }
  }
 }
 // Expand the actual pavement in both axes, including rounded corners and
 // roads just outside the selected area. Integral queries are constant time.
 const stride=w+1,sum=new Uint32Array((d+1)*stride)
 for(let z=0;z<d;z++){
  let count=0
  for(let x=0;x<w;x++){
   count+=cells[z*w+x]&PAVED
   sum[(z+1)*stride+x+1]=sum[z*stride+x+1]+count
  }
 }
 for(let z=setback;z<d-setback;z++){
  if(!(z%32))await pause()
  for(let x=setback;x<w-setback;x++){
   const first=(z-setback)*stride+x-setback,last=first+(2*setback+1)*stride,len=2*setback+1
   if(sum[last+len]-sum[last]!==sum[first+len]-sum[first])cells[z*w+x]|=SETBACK
  }
 }
 let touched=0
 function reserve(b:Bounds){
  const x0=Math.max(box.minX,b.minX),x1=Math.min(box.maxX,b.maxX)
  const z0=Math.max(box.minZ,b.minZ),z1=Math.min(box.maxZ,b.maxZ)
  if(x0>x1||z0>z1)return
  if((touched+=(x1-x0+1)*(z1-z0+1))>16_000_000)throw Error('地块周围已有建筑过密，请缩小选区')
  for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++)cells[index(x,z)]|=GAP
 }
 // Leave pre-existing door channels open all the way to a nearby curb.
 // The final pedestrian audit also checks paths which need turns.
 for(const o of ctx.index.query(expand(area,Math.max(16,gap)))){
  if(o.kind!=='building')continue
  reserve(expand(bounds(o),gap))
  for(const {door,outside} of districtEntries(o)){
   const dx=outside.x-door.x,dz=outside.z-door.z
   for(let k=1;k<=16;k++){
    const x=door.x+k*dx,z=door.z+k*dz
    if(!hit(area,x,z))continue
    const i=index(x,z)
    if(cells[i]&PAVED)break
    cells[i]|=ENTRANCE
   }
  }
 }
 const rows:Row[]=[]
 const fronts:Front[]=['north','south','west','east']
 for(const front of fronts){
  const alongX=front==='north'||front==='south',sign=front==='north'||front==='west'?1:-1
  const first=alongX?area.minX:area.minZ,last=alongX?area.maxX:area.maxZ
  for(let line=alongX?area.minZ:area.minX;line<=(alongX?area.maxZ:area.maxX);line++){
   if(!(line%32))await pause()
   let row:Row|undefined
   for(let u=first;u<=last;u++){
    const i=alongX?index(u,line):index(line,u)
    if(!owner[i]||(cells[i+sign*(alongX?w:1)]&PAVED)){row=undefined;continue}
    const y=elevation[i],roadId=names[owner[i]-1]
    if(row&&row.roadId===roadId&&row.y===y)row.to=u
    else{
     row={front,alongX,sign,line,from:u,to:u,y,roadId}
     rows.push(row)
    }
   }
  }
 }
 function reason(p:Point,building:boolean,ignoreGap=false){
  const {x,y,z}=p
  if(!hit(area,x,z))return '选区边缘可用空间不足'
  const c=survey.at(x,z)
  if(c.blocked)return c.blocked
  if(c.water||c.buffer)return '水面或河岸退避带'
  if(c.y===null)return '地形未知'
  if(c.y!==y)return '地基或入口与人行道不同高'
  const mask=cells[index(x,z)]
  // Building spacing can extend across a street. It bars a second facade,
  // but pedestrians may still use the unbuilt gap to reach the sidewalk.
  if(mask&ENTRANCE||building&&!ignoreGap&&mask&GAP)return occupied
  if(mask&PAVED||building&&mask&SETBACK)return pavement
 }
 function open(p:Point,id:string){
  const i=index(p.x,p.z)
  return hit(area,p.x,p.z)&&names[owner[i]-1]===id&&elevation[i]===p.y&&
   !(cells[i]&(LAMP|ENTRANCE))&&!survey.at(p.x,p.z).blocked
 }
 return {rows,reason,open,reserve}
}
export type FrontageGrid=Awaited<ReturnType<typeof frontageGrid>>
