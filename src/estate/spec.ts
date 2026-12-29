import type {Bounds,Project} from '../model'
import type {EstateSpec,EstateRecord,RectXZ,EstateGate} from './types'

function fields(v:unknown,keys:string){
 if(!v||typeof v!=='object'||Array.isArray(v))throw Error('小区参数应为对象')
 const extra=Object.keys(v).find(k=>!keys.split(' ').includes(k))
 if(extra!==undefined)throw Error('小区含未知参数 '+extra.slice(0,48))
 return v as Record<string,unknown>
}
function integer(n:unknown,lo:number,hi:number,label:string,fallback?:number){
 if(n===undefined&&fallback!==undefined)return fallback
 if(typeof n!=='number'||!Number.isSafeInteger(n)||n<lo||n>hi)throw Error(label+' 须为 '+lo+'–'+hi+' 的整数')
 return n
}
function key(v:unknown){
 if(typeof v!=='string'||!/^[-.\w]{1,128}$/.test(v))throw Error('请指定合法的小区、院门和道路编号')
 return v
}
function preset(condition:boolean):asserts condition{
 if(!condition)throw Error('小区 v1 仅支持均衡分组、实心砖墙、三格步道和 1–4 个同侧院门')
}
export function estateSpec(raw:unknown,area:Bounds):EstateSpec{
 const e=fields(raw,'version key boundary layout grouping crowding minGap building wall gates walk greenReservePercent')
 const b=fields(e.boundary,'minX minZ maxX maxZ')
 const minX=integer(b.minX,area.minX,area.maxX,'院界最小 X'),minZ=integer(b.minZ,area.minZ,area.maxZ,'院界最小 Z')
 const boundary:RectXZ={minX,maxX:integer(b.maxX,minX,area.maxX,'院界最大 X'),
  minZ,maxZ:integer(b.maxZ,minZ,area.maxZ,'院界最大 Z')}
 const h=fields(e.building===undefined?{}:e.building,'width depth floors plinthHeight')
 const wall=fields(e.wall===undefined?{}:e.wall,'style height thickness postEvery')
 const walk=fields(e.walk===undefined?{}:e.walk,'mainWidth branchWidth surface')
 const fixed=(v:unknown,value:unknown)=>v===undefined||v===value
 const thickness=integer(wall.thickness,1,3,'砖墙厚度',1)
 preset(fixed(e.version,1)&&fixed(e.grouping,'balanced')&&fixed(wall.style,'brick')&&
  fixed(walk.mainWidth,3)&&fixed(walk.branchWidth,3)&&fixed(walk.surface,'plain')&&Array.isArray(e.gates)&&e.gates.length>=1&&e.gates.length<=4)
 const gates=e.gates.map((item,i):EstateGate=>{
  const g=fields(item,'key side offset width required targetRoadIds')
  const side=g.side===undefined?'south':g.side
  if(side!=='south'&&side!=='north'&&side!=='east'&&side!=='west')throw Error('院门方向无效')
  const length=1+(side==='north'||side==='south'?boundary.maxX-minX:boundary.maxZ-minZ)
  const width=integer(g.width,3,15,'院门净宽',7),end=Math.floor(width/2)+thickness+1
  if(!(width%2)||length<2*end+1)throw Error('院门净宽须为奇数，两侧要保留门柱和转角')
  const offset=integer(g.offset,end,length-1-end,'院门位置（须避开转角和门柱）',Math.floor(length/2))
  preset((g.required===undefined||typeof g.required==='boolean')&&Array.isArray(g.targetRoadIds)&&g.targetRoadIds.length===1)
  return {key:key(g.key===undefined?side+(i?'-'+(i+1):'-main'):g.key),side,offset,width,required:g.required!==false,targetRoadIds:[key(g.targetRoadIds[0])]}
 })
 if(!gates.some(g=>g.required))throw Error('小区至少需要一个必达院门')
 for(const [i,g] of gates.entries())for(const h of gates.slice(0,i)){
  if(g.side!==h.side||g.targetRoadIds[0]!==h.targetRoadIds[0])throw Error('当前支持同侧院门接入同一条公共道路')
  if(Math.abs(g.offset-h.offset)<(g.width+h.width)/2+2)throw Error('院门位置 '+g.offset+' 与 '+h.offset+' 的门洞或门柱重叠')
  if(g.key===h.key)throw Error('院门编号重复')
 }
 const layout=e.layout===undefined?'rows':e.layout
 if(layout!=='rows'&&layout!=='staggered')throw Error('小区仅支持行列或错列布局')
 return {
  version:1,key:key(e.key===undefined?'estate-'+minX+'-'+minZ:e.key),boundary,layout,
  crowding:integer(e.crowding,0,100,'拥挤度',45),
  ...(e.minGap===undefined?{}:{minGap:integer(e.minGap,1,32,'最小楼间净距')}),
  building:{width:integer(h.width,11,31,'面宽',17),depth:integer(h.depth,11,31,'进深',17),
   floors:integer(h.floors,1,48,'层数',6),plinthHeight:integer(h.plinthHeight,0,4,'台基高度',2)},
  wall:{height:integer(wall.height,2,12,'墙高',3),postEvery:integer(wall.postEvery,3,12,'墙柱间隔',6),thickness},gates,
  greenReservePercent:integer(e.greenReservePercent,0,100,'绿地预留比例',15)
 }
}

export const estateId=(r:EstateRecord)=>r.groups[0][0]
// The suggested wall leaves a short entrance walk. The solver later reads
// the true road raster and rejects unusable bends or changes of elevation.
export function suggestBoundary(a:Bounds,side:string,road?:Bounds){
 const b={minX:a.minX+8,maxX:a.maxX-8,minZ:a.minZ+6,maxZ:a.maxZ-6}
 if(side==='north')b.minZ=road?Math.max(b.minZ,road.maxZ+5):a.minZ+19
 if(side==='south')b.maxZ=road?Math.min(b.maxZ,road.minZ-5):a.maxZ-19
 if(side==='west')b.minX=road?Math.max(b.minX,road.maxX+5):a.minX+19
 if(side==='east')b.maxX=road?Math.min(b.maxX,road.minX-5):a.maxX-19
 return b
}
export function savedEstates(p:Project){
 return p.estates?.slice(-16).map(r=>({revisit:estateId(r),area:r.spec.area,estate:r.spec.estate,counts:r.spec.counts}))
}
export function findEstate(p:Project,id:string){
 const record=p.estates?.find(r=>estateId(r)===id)
 if(!record)throw Error('没有此已确认小区，请从当前工程中选择')
 return record
}
export function moveGate(spec:EstateSpec,raw:unknown){
 const edit=fields(raw,'gateOffset gateKey')
 const gate=edit.gateKey===undefined?spec.gates[0]:spec.gates.find(g=>g.key===edit.gateKey)
 if(!gate)throw Error('找不到要调整的院门')
 const offset=integer(edit.gateOffset,0,1023,'院门位置')
 return {...spec,gates:spec.gates.map(g=>g===gate?{...g,offset}:g)}
}
