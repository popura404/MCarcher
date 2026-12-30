import type {Bounds,Project} from '../model'
import {FACADES,type Facade} from '../../engine/model.ts'
import {generatorRefPattern,packVersionPattern,packDigestPattern} from '../../world/packs.cjs'
import {eraNames,eraDefaults,changeEra} from './eras'
import type {EraMode} from './types'
import type {EstateSpec,EstateRecord,RectXZ,EstateGate,EstateEra} from './types'
export {eraNames,eraDefaults}
export type {EstateEra,EstateEdit,WallStyle,WalkSurface} from './types'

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
 if(!condition)throw Error('小区仅支持均衡分组和 1–4 个院门')
}
function eraKey(value:unknown):EstateEra{
 if(typeof value!=='string'||!Object.hasOwn(eraNames,value))throw Error('小区年代无效')
 return value as EstateEra
}
function facadeKey(value:unknown):Facade{
 if(!FACADES.includes(value as Facade))throw Error('住宅立面样式无效')
 return value as Facade
}
// Loading an expanded record must not depend on an installed pack.
export function provenance(raw:unknown){
 const {ref,version,digest}=fields(raw,'ref version digest')
 if(typeof ref!=='string'||!generatorRefPattern.test(ref)||typeof version!=='string'||!packVersionPattern.test(version)||
  typeof digest!=='string'||!packDigestPattern.test(digest))
  throw Error('小区生成器引用、版本或摘要无效')
 return {ref,version,digest}
}
export function estatePlinth(e:EstateSpec,home:number){
 return e.plinths?.find(p=>p.home===home)?.plinthHeight??e.building.plinthHeight
}
export function estateSpec(raw:unknown,area:Bounds,homes=32,choose?:(e:EstateSpec,indices:number[],autoSides:number[])=>void):EstateSpec{
 const e=fields(raw,'version key boundary layout grouping crowding minGap building wall gates walk greenReservePercent era generator facades plinths')
 const era=e.era===undefined?undefined:eraKey(e.era),defaults=era?eraDefaults[era]:undefined
 let facades:EstateSpec['facades']
 if(e.facades!==undefined){
  if(!Array.isArray(e.facades)||!e.facades.length||e.facades.length>homes)throw Error('单楼立面数量无效')
  let last=0
  facades=e.facades.map(f=>{
   const {home,facade}=fields(f,'home facade')
   last=integer(home,last+1,homes,'立面楼号（升序且不可重复）')
   return {home:last,facade:facadeKey(facade)}
  })
 }
 let plinths:EstateSpec['plinths']
 if(e.plinths!==undefined){
  if(!Array.isArray(e.plinths)||!e.plinths.length||e.plinths.length>homes)throw Error('单楼台基数量无效')
  let last=0
  plinths=e.plinths.map(p=>{
   const {home,plinthHeight}=fields(p,'home plinthHeight')
   last=integer(home,last+1,homes,'台基楼号（升序且不可重复）')
   return {home:last,plinthHeight:integer(plinthHeight,0,4,'单楼台基高度')}
  })
 }
 const b=fields(e.boundary,'minX minZ maxX maxZ')
 const minX=integer(b.minX,area.minX,area.maxX,'院界最小 X'),minZ=integer(b.minZ,area.minZ,area.maxZ,'院界最小 Z')
 const boundary:RectXZ={minX,maxX:integer(b.maxX,minX,area.maxX,'院界最大 X'),
  minZ,maxZ:integer(b.maxZ,minZ,area.maxZ,'院界最大 Z')}
 const h={...defaults?.building,...fields(e.building===undefined?{}:e.building,'width depth floors plinthHeight')}
 const wall={...defaults?.wall,...fields(e.wall===undefined?{}:e.wall,'style height thickness postEvery plaques')}
 const walk=fields(e.walk===undefined?{}:e.walk,'mainWidth branchWidth surface')
 const fixed=(v:unknown,value:unknown)=>v===undefined||v===value
 const thickness=integer(wall.thickness,1,3,'围墙厚度',1)
 const mainWidth=integer(walk.mainWidth,3,7,'主路宽度',defaults?.walk.mainWidth??3)
 const branchWidth=integer(walk.branchWidth,2,Math.min(mainWidth,5),'支路宽度',Math.min(mainWidth,defaults?.walk.branchWidth??3))
 const surface=walk.surface===undefined?defaults?.walk.surface??'plain':walk.surface
 if(wall.style!==undefined&&wall.style!=='brick'&&wall.style!=='rail'&&wall.style!=='hedge'&&wall.style!=='openHedge')throw Error('围墙样式无效')
 if(wall.plaques!==undefined&&typeof wall.plaques!=='boolean')throw Error('请明确是否设置彩色门牌')
 if(wall.plaques&&wall.style==='openHedge')throw Error('开放式矮绿篱没有实心门柱，请关闭彩色门牌或改用封闭围墙')
 if(mainWidth%2!==1||surface!=='plain'&&surface!=='brick'&&surface!=='stone')throw Error('主路须为 3、5、7 格，铺装须为 plain、brick 或 stone')
 preset(fixed(e.version,1)&&fixed(e.grouping,'balanced')&&Array.isArray(e.gates)&&e.gates.length>=1&&e.gates.length<=4)
 const omitted:number[]=[],autoSides:number[]=[]
 const gates=e.gates.map((item,i):EstateGate=>{
  const g=fields(item,'key side offset width required use targetRoadIds')
  const auto=g.side==='auto'
  if(auto){
   if(!choose)throw Error('仅新建小区可以自动选择院门方向')
   autoSides.push(i)
  }
  const use=g.use
  if(use!==undefined&&use!=='pedestrian'&&use!=='mixed'&&use!=='vehicle')throw Error('院门用途应为步行、混合或车行')
  const side=g.side===undefined||auto?'south':g.side
  if(side!=='south'&&side!=='north'&&side!=='east'&&side!=='west')throw Error('院门方向无效')
  const length=1+(auto?Math.max(boundary.maxX-minX,boundary.maxZ-minZ):side==='north'||side==='south'?boundary.maxX-minX:boundary.maxZ-minZ)
  const width=integer(g.width,3,15,'院门净宽',7),end=Math.floor(width/2)+thickness+1
  if(!(width%2)||length<2*end+1||width<mainWidth)throw Error('院门净宽须为奇数且不小于主路宽度，两侧要保留门柱和转角')
  const offset=integer(g.offset,end,length-1-end,'院门位置（须避开转角和门柱）',Math.floor(length/2))
  if(g.offset===undefined)omitted.push(i)
  preset((g.required===undefined||typeof g.required==='boolean')&&Array.isArray(g.targetRoadIds)&&g.targetRoadIds.length===1)
  return {key:key(g.key===undefined?(auto?'auto':side)+(i?'-'+(i+1):'-main'):g.key),side,offset,width,...(use&&use!=='pedestrian'?{use}:{}),required:g.required!==false,targetRoadIds:[key(g.targetRoadIds[0])]}
 })
 if(!gates.some(g=>g.required&&g.use!=='vehicle'))throw Error('小区至少需要一个必达院门，须允许步行')
 const layout=e.layout===undefined?defaults?.layout??'rows':e.layout
 if(layout!=='rows'&&layout!=='staggered')throw Error('小区仅支持行列或错列布局')
 const spec:EstateSpec={
  version:1,key:key(e.key===undefined?'estate-'+minX+'-'+minZ:e.key),boundary,layout,
  ...(era?{era}:{}),...(facades?{facades}:{}),...(plinths?{plinths}:{}),
  ...(e.generator===undefined?{}:{generator:provenance(e.generator)}),
  crowding:integer(e.crowding,0,100,'拥挤度',defaults?.crowding??45),
  ...(e.minGap===undefined?{}:{minGap:integer(e.minGap,1,32,'最小楼间净距')}),
  building:{width:integer(h.width,11,31,'面宽',17),depth:integer(h.depth,11,31,'进深',17),
   floors:integer(h.floors,1,48,'层数',6),plinthHeight:integer(h.plinthHeight,0,4,'台基高度',2)},
  wall:{height:integer(wall.height,2,12,'墙高',3),postEvery:integer(wall.postEvery,3,12,'墙柱间隔',6),thickness,
   ...(wall.style?{style:wall.style}:{}),...(wall.plaques?{plaques:true}:{})},gates,
  ...(era||e.walk!==undefined?{walk:{mainWidth,branchWidth,surface}}:{}),
  greenReservePercent:integer(e.greenReservePercent,0,100,'绿地预留比例',defaults?.greenReservePercent??15)
 }
 if(omitted.length||autoSides.length)choose?.(spec,omitted,autoSides)
 for(const [i,g] of gates.entries())for(const h of gates.slice(0,i)){
  if(g.side===h.side&&Math.abs(g.offset-h.offset)<(g.width+h.width)/2+2)throw Error('院门位置 '+g.offset+' 与 '+h.offset+' 的门洞或门柱重叠')
  if(g.key===h.key)throw Error('院门编号重复')
 }
 return spec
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
 return p.estates?.slice(-16).map(r=>({revisit:estateId(r),area:r.spec.area,estate:r.spec.estate,counts:r.spec.counts,
  ...(r.pendingClosure?{pendingClosure:true}:{})}))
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

export function estateRevision(spec:EstateSpec,raw:unknown,area:Bounds,homes=32):EstateSpec{
 const edit=fields(raw,'gateOffset gateKey era eraMode home facade walk wall count crowding plinthHeight')
 if(edit.eraMode!==undefined&&edit.era===undefined)throw Error('切换方式须同时指定年代')
 if(edit.count!==undefined||edit.crowding!==undefined){
  fields(raw,'count crowding')
  if(edit.count===33)throw Error('每院最多 32 栋，33 栋可拆成 17 + 16 栋')
  const count=integer(edit.count,1,32,'住宅栋数',homes)
  const crowding=integer(edit.crowding,0,100,'拥挤度',spec.crowding)
  const facades=spec.facades?.filter(f=>f.home<=count),plinths=spec.plinths?.filter(p=>p.home<=count)
  return estateSpec({...spec,crowding,facades:facades?.length?facades:undefined,
   plinths:plinths?.length?plinths:undefined},area,count)
 }
 if(edit.plinthHeight!==undefined){
  fields(raw,'home plinthHeight')
  const home=integer(edit.home,1,homes,'台基楼号'),plinthHeight=integer(edit.plinthHeight,0,4,'单楼台基高度')
  const plinths=(spec.plinths??[]).filter(p=>p.home!==home)
  if(plinthHeight!==spec.building.plinthHeight)plinths.push({home,plinthHeight})
  return estateSpec({...spec,plinths:plinths.length?plinths.sort((a,b)=>a.home-b.home):undefined},area,homes)
 }
 if(edit.gateOffset!==undefined||edit.gateKey!==undefined)return estateSpec(moveGate(spec,raw),area,homes)
 if(edit.era!==undefined){
  fields(raw,'era eraMode')
  const era=eraKey(edit.era)
  return estateSpec(changeEra(spec,era,edit.eraMode as EraMode|undefined),area,homes)
 }
 if(edit.home!==undefined||edit.facade!==undefined){
  fields(raw,'home facade')
  const home=integer(edit.home,1,homes,'立面楼号'),facade=facadeKey(edit.facade)
  const facades=[...(spec.facades??[]).filter(f=>f.home!==home),{home,facade}].sort((a,b)=>a.home-b.home)
  return estateSpec({...spec,facades},area,homes)
 }
 const wall=edit.wall===undefined?undefined:fields(edit.wall,'style plaques')
 const walk=edit.walk===undefined?undefined:fields(edit.walk,'surface')
 if(!wall&&!walk||wall&&wall.style===undefined&&wall.plaques===undefined||walk&&walk.surface===undefined)
  throw Error('请明确围墙样式、彩色门牌或步道铺装')
 return estateSpec({...spec,wall:{...spec.wall,...wall},...(walk?{walk:{...spec.walk,...walk}}:{})},area,homes)
}
