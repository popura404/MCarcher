import {buildingEntries,entranceReach,generate,type Emit} from '../../engine/index.ts'
import {roadBudget} from '../agent-sample'
import {bounds,design,hit,terrainHeight,touches,type Bounds,type Item,type Project} from '../model'
import {checkArea} from '../terrain/archive'
import {shoreDistances} from '../terrain/factors'
import {createGrid} from '../terrain/grid'
import {materialResolver} from '../terrain/properties'
import {natureBlock,tiles,tileBlock} from '../terrain/store'
import {raster} from '../terrain/tool-geometry'
import {variation} from '../urban/lot-appearance'
import {landscapeItem} from './plant'
import {canopyBudget} from './canopy'
import {facing} from './slots'
import {slotKey} from './spec'
import {windowGap,windowRays} from './windows'
import {hydraulicWorks,makePromenade,promenadePrefix} from './promenade'
import type {LandscapeSpec,PlantResult} from './types'

export function isWaterfront(o:Item){
 return o.kind==='terrain'&&!o.hidden&&!!o.nature&&hydraulicWorks.has(o.nature.operation)&&o.nature.parameters.fillWater!==false
}

function survey(project:Project,s:LandscapeSpec,area:Bounds,keep:Map<string,Item>,signal?:AbortSignal){
 const source=project.objects.find(o=>o.id===s.targetId)
 if(!source||source.kind!=='terrain'||!source.nature||!isWaterfront(source))
  throw Error('请指定可见的河道、湖泊、海湾或岸线图层')
 checkArea(area)
 // Read a halo even when the selected land does not contain the river.
 // Never truncate the distance field at the local repaint boundary.
 const maxBank=source.nature.operation==='shore'||source.nature.parameters.shore?128:64
 const pad=maxBank+16+s.setback+s.clearWidth
 const clip={minX:area.minX-pad,maxX:area.maxX+pad,minZ:area.minZ-pad,maxZ:area.maxZ+pad,minY:-64,maxY:319}
 const r=raster(clip),{index,size}=r,wet=new Uint8Array(size),bank=new Uint8Array(size),blocked=new Uint8Array(size)
 const terrain=project.objects.filter(o=>o.kind==='terrain')
 const grid=createGrid({...project,objects:terrain},clip),resolve=materialResolver(project.catalog?.blocks)
 const later=terrain.slice(terrain.indexOf(source)+1).filter(o=>!o.hidden&&touches(bounds(o),clip))
 const originalWet=new Uint8Array(size),surface=new Int16Array(size)
 const water=/^minecraft:water(?:\[|$)/
 let work=0
 function charge(n:number){
  if((work>>12)!==((work+n)>>12))signal?.throwIfAborted()
  if((work+=n)>8_000_000)throw Error('滨水障碍物或候选点过多，请缩小范围')
 }
 // Later layers can even replace the same water state. Comparing surface
 // heights or materials alone would still attribute it to a buried river.
 function replaced(x:number,y:number,z:number){
  charge(later.length)
  return later.some(o=>{
   if(o.nature)return natureBlock(o,x,y,z)!==undefined
   if(!hit(bounds(o),x,z))return false
   const top=terrainHeight(o,x,z)
   return y>=Math.min(top,o.y)&&y<=Math.max(top,o.y,o.water?o.sea:o.min)
  })
 }
 function reserve(b:Bounds){
  if(!touches(b,clip))return
  const x=Math.max(clip.minX,b.minX),X=Math.min(clip.maxX,b.maxX)
  for(let z=Math.max(clip.minZ,b.minZ);z<=Math.min(clip.maxZ,b.maxZ);z++){
   charge(X-x+1)
   blocked.fill(1,index(x,z),index(X,z)+1)
  }
 }
 project.zones.forEach(reserve)
 for(const r of project.cityPlans??[])r.spec.noBuild.forEach(reserve)
 for(const r of project.estates??[]){
  reserve({...clip,...r.spec.estate.boundary})
  r.spec.noBuild.forEach(reserve)
 }
 for(const r of project.landscapes??[])if(r.spec.kind==='park')reserve(r.area)
 const roots=new Uint8Array(size),gap=s.spacing
 function root(x:number,z:number){
  charge(4*gap*gap)
  for(let u=1-gap;u<gap;u++)for(let v=1-gap;v<gap;v++)
   if(u*u+v*v<gap*gap&&hit(clip,x+u,z+v))roots[index(x+u,z+v)]=1
 }
 const structures:Item[]=[]
 const roads=roadBudget(8_000_000)
 const objects=new Map(project.objects.map(o=>[o.id,o]))
 const kept=new Map<string,string>()
 for(const [key,o] of keep){
  kept.set(o.id,key)
  objects.set(o.id,o)
 }
 for(const o of objects.values()){
  signal?.throwIfAborted()
  const b=bounds(o)
  if(!touches(clip,b))continue
  if(o.kind==='terrain'){
   if(!o.nature){if(o.locked||o.hidden||o.manual)reserve(b);continue}
   if(!o.locked&&!o.hidden&&!o.manual&&!hydraulicWorks.has(o.nature.operation))continue
   // Preserve every authored hydraulic column, including dry revetments,
   // towpaths, flood walls and bank fixtures. Cached surface heights alone
   // cannot prove that the chosen layer still owns a visible water surface.
   for(const t of tiles(o.nature,clip)){
    charge(256)
    for(let i=0;i<256;i++){
     if(t.columns[i]===t.columns[i+1])continue
     const x=t.cx*16+(i&15),z=t.cz*16+(i>>4)
     if(!hit(clip,x,z))continue
     const j=index(x,z)
     blocked[j]=1
     if(o!==source)continue
     for(let k=t.columns[i]+3;k<t.columns[i+1];k+=4)
      if(water.test(t.palette[t.columns[k+2]])){originalWet[j]=1;break}
     const {water:y,top}=grid.column(x,z)
     if(y!==null&&water.test(tileBlock(t,x,y,z)??'')&&!replaced(x,y,z)){
      wet[j]=bank[j]=1
      surface[j]=y
     }
     else if(top!==null&&tileBlock(t,x,top,z)!==undefined&&!replaced(x,top,z))bank[j]=1
    }
   }
  }else if(o.kind==='building'){
   if(!o.hidden)structures.push(o)
   const gap=windowGap(s)
   reserve({...b,minX:b.minX-gap,maxX:b.maxX+gap,minZ:b.minZ-gap,maxZ:b.maxZ+gap})
   const n=entranceReach(o)+4
   for(const e of buildingEntries(o))for(const {x,z,dx,dz} of e.lanes)
    reserve({...clip,minX:x+Math.min(dx,0)*n-1,maxX:x+Math.max(dx,0)*n+1,
     minZ:z+Math.min(dz,0)*n-1,maxZ:z+Math.max(dz,0)*n+1})
  }else{
   if(o.kind==='road')roads([o.hidden?{...o,hidden:false}:o],clip)
   else charge(o.template.blocks.length/2)
   if(!o.hidden)structures.push(o)
   // Hidden objects still reserve their footprint, but cannot mask water.
   if(o.hidden)generate([o],(x,y,z)=>{
    charge(1)
    blocked[index(x,z)]=1
    if(o.kind==='prefab'&&y===o.y&&kept.get(o.id)?.startsWith('tree-'))root(x,z)
   },clip)
  }
 }
 if(source.nature.operation==='shore'){
  // An independent shore tool only coats dry land. Associate it with
  // current water within its coating width, never an unrelated lake.
  const reach=Number(source.nature.parameters.width),edge=shoreDistances(bank,r.width,r.depth)
  for(let i=0;i<size;i++){
   if(!(i%4096))signal?.throwIfAborted()
   if(edge[i]>reach)continue
   const {x,z}=r.point(i)
   const y=grid.column(x,z).water
   if(y!==null){wet[i]=originalWet[i]=1;surface[i]=y}
  }
 }
 // Terrain is emitted first, then merged roads, buildings, prefabs and
 // manual edits. Only a write at the water level replaces that surface.
 // The footprint of an elevated bridge still excludes planting.
 // Use the same 3D clearance in both planting orders. A retained canopy
 // can shade a new seat and a retained seat can sit below a new canopy.
 const used=new Set<number>()
 const cell=(x:number,y:number,z:number)=>index(x,z)*384+y+64
 function occupy(x:number,y:number,z:number){
  if(used.size>=1_000_000)throw Error('保留绿化的方块数量过多，请缩小选区')
  if(y<=319&&hit(clip,x,z))used.add(cell(x,y,z))
 }
 function reservePath(x:number,y:number,z:number){
  for(let h=0;h<=(s.allowCanopyOverWalk?4:16);h++)occupy(x,y+h,z)
 }
 let retained:Item|undefined,seat:Bounds|undefined
 const emit:Emit=(x,y,z,state)=>{
  charge(1)
  const i=index(x,z)
  if(retained?.kind==='prefab'){
   occupy(x,y,z)
   if(kept.get(retained.id)?.startsWith(promenadePrefix))reservePath(x,y,z)
   if(y===retained.y&&kept.get(retained.id)?.startsWith('tree-'))root(x,z)
   if(seat&&y===seat.minY){
    occupy(x,y+1,z);occupy(x,y+2,z)
    // The lower slab is the front row. Reserve its five landing cells.
    if(state.startsWith('minecraft:spruce_slab')){
     const dx=seat.maxX-seat.minX===1?x===seat.minX?-1:1:0
     const dz=seat.maxZ-seat.minZ===1?z===seat.minZ?-1:1:0
     occupy(x+dx,y,z+dz);occupy(x+dx,y+1,z+dz)
    }
   }
  }else blocked[i]=1
  if(wet[i]&&surface[i]===y)wet[i]=0
 }
 emit.source=id=>{
  const key=kept.get(id)
  retained=key?objects.get(id):undefined
  seat=retained&&key?.startsWith('seat-')?bounds(retained):undefined
 }
 if(s.windowSight)for(const o of structures)if(o.kind==='building')windowRays(o,clip,charge,occupy)
 design(structures,emit,clip)
 if(!wet.includes(1))throw Error('所选岸线附近没有可核实的水面，请核对水体图层或调整范围')
 const dist=shoreDistances(wet,r.width,r.depth)
 if(originalWet.some((v,i)=>v&&!wet[i])){
  // Posts can still protrude above later fill. They remain obstacles,
  // but no longer establish a planting contour along a vanished reach.
  const before=shoreDistances(originalWet,r.width,r.depth)
  for(let i=0;i<size;i++)if(dist[i]>before[i]+1)bank[i]=0
 }
 const edge=shoreDistances(bank,r.width,r.depth)
 // Leave a walking strip outside the works as well as a setback from
 // water. Both distances use final world columns, not control points.
 for(let i=0;i<size;i++)edge[i]=Math.min(dist[i]-s.setback,edge[i]-s.clearWidth)
 const heights=surface.fill(-32768)
 function soil(x:number,z:number){
  const i=index(x,z)
  if(blocked[i]||dist[i]>pad-8)return
  if(heights[i]!==-32768)return heights[i]
  const c=grid.column(x,z),y=c.ground
  if(y===null||c.unknown||c.artificial||c.vegetation||c.water!==null||c.top!==y)return
  for(const k of [y,y-1]){
   const state=grid.block(x,k,z)
   if(!state||!resolve(state).support)return
  }
  return heights[i]=y
 }
 return {index,edge,soil,charge,roots,root,cell,used,dist,reservePath}
}

type Spot={x:number,z:number,turn:number,seed:number,key:string,kind:'tree'|'bush'|'seat'|'railing'}
export function plantWaterfront(project:Project,s:LandscapeSpec,area:Bounds,keep:Map<string,Item>,signal?:AbortSignal):PlantResult{
 signal?.throwIfAborted()
 if(project.world||s.kind!=='waterfront')throw Error('滨水绿化仅适用于未关联存档的水体图层')
 const {index,edge,soil,charge,roots,root,cell,used,dist,reservePath}=survey(project,s,area,keep,signal)
 const {spacing,seed}=s,spots:Spot[]=[],preserved=new Set([...keep.keys()].map(slotKey))
 const prefix=Math.floor(variation(1997,'waterfront-1/'+s.key+'/'+s.targetId)*4294967296).toString(36)
 const result:PlantResult={items:[],target:0,trees:0,shrubs:0,furniture:0,skipped:[]}
 const pathKey=promenadePrefix+prefix
 if(preserved.has(pathKey)){
  if(!s.promenade)throw Error('原滨水步道跨界、锁定或已手改，请先核对保留范围')
 }else if(s.promenade){
  if(keep.size>=512)throw Error('保留物件已达上限，无法新建滨水步道')
  const path=makePromenade(pathKey,area,s.clearWidth,(x,z)=>{
   const i=index(x,z)
   if(dist[i]<s.setback||edge[i]>3)return
   const y=soil(x,z)
   if(y===undefined)return
   for(let h=0;h<=(s.allowCanopyOverWalk?4:16);h++)if(used.has(cell(x,y+h,z)))return
   return y
  },charge)
  generate([path],reservePath)
  result.items.push(path)
 }
 // Sample the dry contour on its locally dominant tangent. Use absolute
 // stations so cutting the selection or losing a slot never reseeds a row.
 // A previous placement may have shifted by two cells along the bank.
 // Consider those original stations but still clip the complete prefab.
 for(let z=area.minZ-2;z<=area.maxZ+2;z++){
  signal?.throwIfAborted()
  for(let x=area.minX-2;x<=area.maxX+2;x++){
   const d=edge[index(x,z)]
   if(d<1||d>=6||d>=2&&d<5)continue
   const tree=d>=5,level=tree?5:1
   let low=level,turn=-1
   for(const [i,[dx,dz]] of facing.entries()){
    const near=edge[index(x+dx,z+dz)]
    if(near<low){turn=i;low=near}
   }
   if(turn<0)continue
   if(!hit(area,x,z)&&!(turn%2?x>=area.minX&&x<=area.maxX:z>=area.minZ&&z<=area.maxZ))continue
   const along=turn%2?z:x
   if(s.railing&&!tree&&along%5===0){
    const key='railing-'+prefix+'-'+x+'-'+z
    if(spots.length>=8192)throw Error('滨水布点过多，请缩小选区')
    if(!preserved.has(key))spots.push({x,z,turn,kind:'railing',key,seed})
   }
   if((along-(tree?0:Math.floor(spacing/2)))%spacing!==0)continue
   const token=prefix+'-'+x+'-'+z
   const seat=!tree&&s.furniture&&variation(seed,'rest/'+token)<.32
   if(!seat&&variation(seed,'select/'+token)>=s.density/100)continue
   const key=(seat?'seat-':'tree-')+token
   if(preserved.has(key))continue
   if(spots.length>=8192)throw Error('滨水布点过多，请缩小选区')
   spots.push({x,z,turn,kind:tree?'tree':seat?'seat':'bush',key,seed:Math.floor(variation(seed,'shape/'+token)*4294967296)})
  }
 }
 const budget=canopyBudget(result,area,s.coveragePercent,keep,(x,z)=>{
  const d=edge[index(x,z)]
  return d>=0&&d<=10
 },signal)
 const cap=Math.min(256,512-keep.size)
 const priority={railing:-1,tree:0,seat:1,bush:2}
 spots.sort((a,b)=>priority[a.kind]-priority[b.kind]||a.seed-b.seed)
 for(const p of spots){
  signal?.throwIfAborted()
  const {kind,key,turn}=p,[dx,dz]=facing[turn]
  if(kind==='tree')result.target++
  let reason='本轮物件数达到上限'
  function place(){
   if(result.items.length>=cap)return
   for(const level of kind==='tree'?[0,1,2]:kind==='bush'?[2]:[0])for(const offset of [0,-1,1,-2,2]){
    const x=p.x+dz*offset,z=p.z-dx*offset,floor=soil(x,z)
    if(floor===undefined||edge[index(x,z)]<1){reason='避让岸带、保护区或已有物件';continue}
    const y=floor
    if(kind==='tree'&&level<2&&roots[index(x,z)]){reason='株距不足';continue}
    const item=landscapeItem(s,key,kind==='bush'?'tree':kind,p.seed,turn*90,level,x,y,z,true)
    const b=bounds(item)
    if(!hit(area,b.minX,b.minZ)||!hit(area,b.maxX,b.maxZ)||b.minY<area.minY||b.maxY>Math.min(319,area.maxY)){
     reason='选区或高度不足';continue
    }
    const cells:number[]=[]
    let conflict=false
    function check(a:number,h:number,c:number,landing=false){
     charge(1)
     if(h>319){conflict=true;return}
     const ground=soil(a,c),k=cell(a,h,c)
     const i=index(a,c),shade=s.allowCanopyOverWalk&&kind==='tree'&&h>=y+5&&dist[i]>=s.setback
     if(ground===undefined||ground>=h||(h===y+1||landing)&&ground!==y||
      !landing&&!shade&&edge[i]<(kind==='railing'?1:0)||used.has(k))conflict=true
     cells.push(k)
    }
    generate([item],(a,h,c)=>check(a,h,c))
    if(kind==='railing')for(let j=-2;j<=2;j++)for(let d=1;d<=s.clearWidth;d++){
     const a=x+j*dz+d*dx,c=z-j*dx+d*dz
     check(a,y+1,c,true);check(a,y+2,c,true)
    }
    if(kind==='seat')for(let j=-2;j<=2;j++){
     const a=x+j*dz,c=z-j*dx
     for(const h of [1,2])check(a+dx,y+h,c+dz)
     for(const h of [2,3]){check(a,y+h,c);check(a-dx,y+h,c-dz)}
    }
    if(conflict){reason='保留步道、岸线、支撑和树冠净空';continue}
    if(kind==='tree'&&level!==2&&budget&&!budget(item)){reason='滨水带树冠覆盖率达到设定值';continue}
    cells.forEach(k=>used.add(k))
    result.items.push(item)
    if(kind==='seat'||kind==='railing')result.furniture++
    else if(level===2)result.shrubs++
    else{result.trees++;root(x,z)}
    return level
   }
  }
  const level=place()
  if(level===undefined||kind==='tree'&&level===2)
   result.skipped.push({key,x:p.x,z:p.z,reason:(level===2?'改种灌木，':'')+reason})
 }
 return result
}
