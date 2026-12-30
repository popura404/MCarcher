import {buildingEntries,buildingRegions,canonicalState,entranceReach,generate,roadRadius,type Emit} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import {roadBudget} from '../agent-sample'
import {streetTree,type TreeForm} from '../districts/shaded-trees'
import {Layer} from '../districts/site'
import {estateAxes} from '../estate/perimeter'
import type {EstateRecord} from '../estate/types'
import {bounds,hit,touches,type Bounds,type Item,type Project,type Road} from '../model'
import {compileBoxes} from '../structure'
import {materialResolver} from '../terrain/properties'
import {canopyBudget,shapedTree} from './canopy'
import {facility,roofed} from './facilities'
import {facing,streetSlots,type Slot} from './slots'
import {slotKey} from './spec'
import {treeName} from './tree'
import {windowGap,windowRays} from './windows'
import type {LandscapeSpec,PlantResult,StreetSpec} from './types'

export {slotKey}

// The first 17 bits cover ground through the highest crown. Store the
// actual solid voxels, including any explicit clearance writes by roads.
const ALL=(1<<17)-1,CLEAR=31,WALK=1<<17,PATH=1<<18,YARD=1<<19,CROSS=1<<20
const ENTRY=1<<21,WALL=1<<22,BUILDING=1<<23,LAMP=1<<24,ROOT=1<<25,BLOCK=1<<26
const HEAD=1<<27,OTHER_WALK=1<<28,UNSUPPORTED=1<<29
function siteMask(project:Project,road:Road,s:StreetSpec,area:Bounds,signal?:AbortSignal){
 const y0=project.ground,pad=18
 const clip={minX:area.minX-pad,maxX:area.maxX+pad,minZ:area.minZ-pad,maxZ:area.maxZ+pad,minY:y0-1,maxY:y0+16}
 const resolve=materialResolver(project.catalog?.blocks)
 const w=clip.maxX-clip.minX+1,d=clip.maxZ-clip.minZ+1
 if(w>1024+2*pad||d>1024+2*pad||(w-2*pad)*(d-2*pad)>393216)throw Error('绿化选区过大，请缩小范围')
 const mask=new Uint32Array(w*d),protectedY=new Uint32Array(w*d)
 const index=(x:number,z:number)=>(z-clip.minZ)*w+x-clip.minX
 const at=(x:number,z:number)=>mask[index(x,z)]
 let work=0
 function charge(n:number){
  if((work>>12)!==((work+n)>>12))signal?.throwIfAborted()
  if((work+=n)>8_000_000)throw Error('绿化范围内的障碍物过多，请缩小范围')
 }
 function paint(x:number,z:number,X:number,Z:number,bits:number,grid=mask){
  x=Math.max(x,clip.minX);z=Math.max(z,clip.minZ);X=Math.min(X,clip.maxX);Z=Math.min(Z,clip.maxZ)
  if(x>X||z>Z)return
  charge((X-x+1)*(Z-z+1))
  for(let j=z;j<=Z;j++)for(let i=index(x,j);i<=index(X,j);i++)grid[i]|=bits
 }
 function protect(b:Bounds){
  if(b.maxY>=y0&&touches(b,clip))paint(b.minX,b.minZ,b.maxX,b.maxZ,
   (1<<(Math.min(clip.maxY,b.maxY)-y0+1))-(1<<(Math.max(y0,b.minY)-y0)),protectedY)
 }
 project.zones.forEach(protect)
 for(const r of project.cityPlans??[])r.spec.noBuild.forEach(protect)
 for(const r of project.landscapes??[])if(r.spec.kind==='park')protect(r.area)
 const walls=new Set<string>(),paths=new Set<string>()
 const visible=new Map(project.objects.filter(o=>!o.hidden).map(o=>[o.id,o]))
 const yards:EstateRecord[]=[]
 for(const r of project.estates??[]){
  signal?.throwIfAborted()
  r.wallIds.forEach(id=>walls.add(id))
  r.pathIds.forEach(id=>paths.add(id))
  r.spec.noBuild.forEach(protect)
  const e=r.spec.estate,b=e.boundary
  // A stale record must not turn a missing wall, path or home into soil.
  const linked=s.yard&&r.groundY===y0&&e.gates[0].targetRoadIds[0]===road.id&&
   [...r.wallIds,...r.pathIds].every(id=>visible.get(id)?.kind==='prefab')&&
   r.groups.every(ids=>ids.every(id=>visible.get(id)?.kind==='building'))
  if(linked)yards.push(r)
  paint(b.minX,b.minZ,b.maxX,b.maxZ,linked?YARD:ALL|WALL)
  for(const [i,g] of e.gates.entries()){
   const {at:point,outward,reach,thickness}=estateAxes(e,g)
   const t=r.targets[i],width=Math.floor(g.width/2)+1
   const a=point(g.offset-width,reach-thickness-3),b=point(g.offset+width,outward(t.x,t.z))
   paint(Math.min(a.x,b.x),Math.min(a.z,b.z),Math.max(a.x,b.x),Math.max(a.z,b.z),ALL|ENTRY)
  }
 }
 const budget=roadBudget(8_000_000)
 function support(x:number,z:number,state:string){
  if(!resolve(state).support)mask[index(x,z)]|=UNSUPPORTED
 }
 for(const o of project.objects){
  signal?.throwIfAborted()
  const b=bounds(o)
  if(!touches(b,clip))continue
  if(o.kind==='building'){
   const gap=windowGap(s)
   if(s.windowSight)windowRays(o,{...clip,minY:y0},charge,(x,y,z)=>{mask[index(x,z)]|=1<<(y-y0)})
   for(const q of buildingRegions(o,true))paint(q.minX-gap,q.minZ-gap,q.maxX+gap,q.maxZ+gap,ALL|BUILDING)
   for(const e of buildingEntries(o))for(const {x,z,dx,dz} of e.lanes){
    const run=Math.max(entranceReach(o)+3,10)
    paint(x+Math.min(dx,0)*run-1,z+Math.min(dz,0)*run-1,
     x+Math.max(dx,0)*run+1,z+Math.max(dz,0)*run+1,ALL|ENTRY)
   }
  }else if(o.kind==='terrain'){
   paint(b.minX,b.minZ,b.maxX,b.maxZ,ALL)
  }else if(o.kind==='road'){
   budget([o.hidden?{...o,hidden:false}:o],clip)
   const emit:Emit=(x,y,z,state)=>{
    charge(1)
    if(y<y0)return support(x,z,state)
    mask[index(x,z)]|=1<<(y-y0)
    if(o.id===road.id&&y>y0&&!isAir(state))paint(x-1,z-1,x+1,z+1,ALL|LAMP)
   }
   emit.roadSurface=({x,y,z,kind})=>{
    if(y===y0)mask[index(x,z)]|=CLEAR|(o.id!==road.id?CROSS:kind==='sidewalk'?WALK:0)
    if(y===y0&&o.id!==road.id&&kind==='sidewalk')mask[index(x,z)]|=OTHER_WALK
   }
   generate([o],emit,clip)
  }else{
   const reserved=walls.has(o.id)?ALL|WALL:paths.has(o.id)?CLEAR|PATH:0
   charge(o.template.blocks.length/2)
   generate([o],(x,y,z,state)=>{
    if(y<y0)return support(x,z,state)
    mask[index(x,z)]|=reserved|1<<(y-y0)
    if(!reserved&&y<=y0+2)mask[index(x,z)]|=BLOCK
    if(y>=y0+3&&y<=y0+4)mask[index(x,z)]|=HEAD
    if(y===y0&&state==='minecraft:rooted_dirt')mask[index(x,z)]|=ROOT
   },clip)
  }
 }
 // Keep the root and its pit out of cross streets, including their
 // sidewalks. A pair of 1D passes dilates each crossing in linear time.
 const near=new Uint8Array(w*d)
 for(let i=0;i<mask.length;i++)if(mask[i]&CROSS){
  const row=i-i%w
  near.fill(1,Math.max(row,i-s.setback),Math.min(row+w,i+s.setback+1))
 }
 for(let i=0;i<near.length;i++)if(near[i]){
  for(let j=-s.setback;j<=s.setback;j++)if(i+j*w>=0&&i+j*w<mask.length)mask[i+j*w]|=CROSS
 }
 // Reserve sight lines at sharp bends but allow extra collinear controls.
 const r=Math.floor(roadRadius(road))+s.setback-1
 for(let i=1;i<road.points.length-1;i++){
  const a=road.points[i-1],{x,z}=road.points[i],b=road.points[i+1]
  const dx=x-a.x,dz=z-a.z,u=b.x-x,v=b.z-z
  if(dx*u+dz*v<=Math.abs(dx*v-dz*u))paint(x-r,z-r,x+r,z+r,CROSS)
 }
 return {at,index,mask,protectedY,yards}
}

const species:TreeForm[]=['camphor','banyan','flame']
function feature(p:Pick<Slot,'key'|'role'|'rotation'|'seed'>,s:Pick<StreetSpec,'palette'|'crownRadius'|'heightRange'>,level:number,
 x:number,y:number,z:number,aboveOnly=false,depth=1){
 const a=new Layer().at(0,0,p.rotation)
 let name:string
 if(p.role==='seat'){
  name='沿路长椅'
  a.ground(-2,-1,2,0,'polished_andesite')
  a.bench(0,0)
 }else if(p.role==='lamp'){
  name='庭院灯'
  a.dot(0,0,0,'polished_andesite')
  a.post(0,0,1,3,'polished_basalt[axis=y]')
  a.dot(0,4,0,'sea_lantern')
  a.dot(0,5,0,'smooth_stone_slab')
 }else if(p.role==='box'){
  name='沿路花箱'
  a.ground(-1,0,1,0,'polished_andesite')
  a.box(-1,1,0,1,1,0,'bricks')
  a.box(-1,2,0,1,2,0,'flowering_azalea_leaves[persistent=true]')
 }else if(p.role!=='tree'){
  name=facility(a,p.role,depth)
 }else if(level===2){
  name='低矮灌木'
  a.dot(0,0,0,'moss_block')
  a.dot(0,1,0,'azalea_leaves[persistent=true]')
 }else{
  const form=s.palette==='mixed'?species[p.seed%3]:s.palette
  name=(level?'小型':'')+treeName[form]
  if(s.crownRadius!==undefined||s.heightRange)shapedTree(a,s,form,p.seed,!!level)
  else if(!level)streetTree(a,form,p.seed)
  else{
   const wood={camphor:'oak',banyan:'dark_oak',flame:'jungle'}[form],leaves=wood+'_leaves[persistent=true]'
   a.dot(0,0,0,'rooted_dirt')
   a.post(0,0,1,5,wood+'_wood')
   a.box(-2,5,-1,2,6,1,leaves)
   a.box(-1,5,-2,1,6,2,leaves)
   a.box(-1,7,-1,1,7,1,leaves)
  }
 }
 for(const box of a.boxes)box[6]=canonicalState(box[6])
 const id=level===2?p.key.replace(/^tree-/,'bush-'):p.key
 // A median or existing bank keeps its original support and ownership.
 const boxes=aboveOnly?a.boxes.filter(b=>b[4]>0):a.boxes
 if(aboveOnly)for(const b of boxes)b[1]=Math.max(1,b[1])
 return compileBoxes(id,{x,y,z},name,boxes,{cells:0,volume:0,writes:0})
}

export function landscapeItem(s:LandscapeSpec,key:string,role:Slot['role'],seed:number,rotation:number,
 level:number,x:number,y:number,z:number,aboveOnly=false){
 return feature({key,role,seed,rotation},s,level,x,y,z,aboveOnly)
}
function template(p:Slot,s:StreetSpec,level:number,depth:number){
 const o=feature(p,s,level,0,0,0,false,depth)
 const cells:{x:number,z:number,bit:number}[]=[]
 generate([o],(x,y,z)=>cells.push({x,z,bit:1<<y}))
 return {o,b:bounds(o),cells}
}

export function plantStreet(project:Project,road:Road,s:StreetSpec,area:Bounds,keep:Map<string,Item>,signal?:AbortSignal,
 replay?:ReadonlySet<string>):PlantResult{
 signal?.throwIfAborted()
 const {at,index,mask,protectedY,yards}=siteMask(project,road,s,area,signal)
 // A saved slot may have shifted two cells along the curb and six
 // away from it. Replay those keys even if only the final shape fits.
 const sample=replay?.size?{...area,minX:area.minX-8,maxX:area.maxX+8,minZ:area.minZ-8,maxZ:area.maxZ+8}:area
 const slots=streetSlots(road,s,sample,yards,(x,z)=>!!(at(x,z)&PATH),
  (x,z)=>!(at(x,z)&(BUILDING|ENTRY|WALL|PATH)),signal)
 const preserved=new Set([...keep.keys()].map(slotKey))
 const out:PlantResult={items:[],target:0,trees:0,shrubs:0,furniture:0,skipped:[]}
 const budget=canopyBudget(out,area,s.coveragePercent,keep,(x,z)=>!!(at(x,z)&YARD),signal)
 const cap=Math.min(256,512-keep.size),y=project.ground
 for(const p of slots){
  signal?.throwIfAborted()
  if(preserved.has(p.key)||!hit(area,p.x,p.z)&&!replay?.has(p.key))continue
  const tree=p.role==='tree',[dx,dz]=facing[p.rotation/90],roof=roofed(p.role)
  const depth=roof?Math.min(p.role==='arcade'?3:1,road.sidewalk):1
  if(tree)out.target++
  let reason='本轮物件数达到上限'
  function failure(t:ReturnType<typeof template>,x:number,z:number,retreat:number){
   const {b}=t
   if(!hit(area,x+b.minX,z+b.minZ)||!hit(area,x+b.maxX,z+b.maxZ)||
    y<Math.max(area.minY,-64)||y+b.maxY>Math.min(area.maxY,319))return '选区或世界高度不足'
   if(at(x,z)&CROSS)return '路口退让不足'
   if((!p.yard||!tree)&&!(at(x+(1+retreat)*dx,z+(1+retreat)*dz)&(p.yard?PATH:WALK)))return '没有相邻步道'
   for(let j=1;j<=retreat;j++)if(at(x+j*dx,z+j*dz)&(CLEAR|YARD|ENTRY|CROSS))return '路缘退让带不连续'
   if(roof||p.role==='railing'){
    if(roof&&road.sidewalk<2)return '人行道过窄，不加建顶棚'
    const span=roof?3:2
    for(let k=-span;k<=span;k++)for(let j=1;j<=depth;j++){
     const i=index(x+j*dx+k*dz,z+j*dz-k*dx),m=mask[i]
     if(!(m&WALK)||m&(CROSS|ENTRY|LAMP|WALL|BLOCK|BUILDING|YARD|HEAD)||protectedY[i]&CLEAR)
      return '需要连续、无遮挡的人行道和出入口退让'
    }
    if(roof)for(let k=-span;k<=span;k++)for(let j=0;j>=(p.role==='arcade'?0:-2);j--){
     if(at(x+j*dx+k*dz,z+j*dz-k*dx)&(CLEAR|ENTRY|CROSS|LAMP|WALL|BUILDING|YARD))
      return '廊柱或候车区缺少净空'
    }
   }
   if(p.role==='seat')for(let k=-2;k<=2;k++){
    const i=index(x+dx+k*dz,z+dz-k*dx),q=mask[i]
    if(!(q&(p.yard?PATH:WALK))||q&(ENTRY|LAMP|WALL|BUILDING|BLOCK|CROSS)||protectedY[i]&7)
     return '长椅前缺少落脚空间'
   }
   const gap=s.spacing-2
   if(tree)for(let i=1-gap;i<gap;i++)for(let j=1-gap;j<gap;j++)
    if(i*i+j*j<gap*gap&&at(x+i,z+j)&ROOT)return '邻树过近'
   for(const c of t.cells){
    const i=index(x+c.x,z+c.z),m=mask[i]
    if(c.bit===1&&(y<=-64||m&UNSUPPORTED))return '地面下方缺少支撑'
    if(c.bit&protectedY[i])return '触及保护区或禁建区'
    if(m&ENTRY)return '预留出入口'
    if(m&LAMP)return '路灯退让不足'
    if((roof||p.role==='railing')&&m&CROSS)return '路口退让不足'
    if(tree&&s.allowCanopyOverWalk===false&&m&(WALK|PATH|OTHER_WALK))return '树冠不得跨步道'
    if(m&BUILDING)return '建筑或窗前空间不足'
    if(m&WALL||!!(m&YARD)!==p.yard)return '院墙或院界退让不足'
    if(m&c.bit)return m&(WALK|PATH)?'保留步道':'与已有物件或树冠冲突'
   }
  }
  function place(){
   if(out.items.length>=cap)return
   for(let level=0;level<=(tree?2:0);level++){
    const t=template(p,s,level,depth)
    const back=tree&&!p.yard&&level<2&&(s.allowCanopyOverWalk===false||s.heightRange||s.crownRadius)?6:0
    for(let retreat=0;retreat<=back;retreat++)for(const shift of p.shifts){
     const x=p.x+shift*dz-retreat*dx,z=p.z-shift*dx-retreat*dz,blocked=failure(t,x,z,retreat)
     if(blocked){if(shift===p.shifts[0]&&level!==2)reason=blocked;continue}
     const {o,cells}=t
     const item={...o,x:o.x+x,y,z:o.z+z}
     if(tree&&p.yard&&level<2&&budget&&!budget(item)){reason='院内树冠覆盖率达到设定值';continue}
     out.items.push(item)
     for(const c of cells)mask[index(x+c.x,z+c.z)]|=c.bit
     if(!tree)out.furniture++
     else if(level===2)out.shrubs++
     else{out.trees++;mask[index(x,z)]|=ROOT}
     return level
    }
   }
  }
  const level=place()
  if(level===undefined||level===2)out.skipped.push({key:p.key,x:p.x,z:p.z,reason:(level===2?'改种灌木，':'')+reason})
 }
 return out
}
