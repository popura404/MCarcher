import {generate,gradedCells,roadPath,type Band,type GradedCell,type Road} from '../../engine/index.ts'
import {roadBudget} from '../agent-sample'
import {bounds,hit,touches,type Bounds,type Item,type Project} from '../model'
import {materialResolver} from '../terrain/properties'
import {variation} from '../urban/lot-appearance'
import {landscapeItem,slotKey} from './plant'
import {canopyBudget} from './canopy'
import {windowRays} from './windows'
import type {LandscapeSpec,PlantResult} from './types'

// Use the same half-open station intervals as the graded rasterizer.
// A verge is never a median, even if its material matches the centre strip.
function sections(road:Road){
 const {section,spans}=road.network!,length=roadPath(road.points).length
 function profile(bands:Band[]){
  const width=bands.reduce((w,b)=>w+b.width,0)
  let left=-width/2
  return bands.map(({kind,width:w},i)=>{
   const center=left+w/2
   left+=w
   if(kind!=='green'||!bands.slice(0,i).some(b=>b.kind==='lane')||
      !bands.slice(i+1).some(b=>b.kind==='lane'))return
   return {center,width:w}
  })
 }
 const base=profile(section),parts=spans.map(s=>s.section?profile(s.section):base)
 function sectionAt(d:number){
  let lo=0,hi=spans.length
  while(lo<hi){
   const mid=lo+hi>>1
   if(spans[mid].from<=d+1e-7)lo=mid+1
   else hi=mid
  }
  if(!lo)return 0
  const end=spans[lo-1].to
  return d<end-1e-7||d>=length-1e-7&&end>=length-1e-7?lo:0
 }
 return {length,sectionAt,parts:[base,...parts]}
}

/** Keep every voxel, including the crown, above a proven green surface.
 * Emit no floor: ownership and the road's original ground state survive. */
export function plantMedian(project:Project,s:LandscapeSpec,area:Bounds,keep:Map<string,Item>,signal?:AbortSignal):PlantResult{
 signal?.throwIfAborted()
 const {ground}=project
 const dense='中央绿带复核超出预算，请缩小选区或分段规划'
 if(project.world||ground< -64||ground>=319)throw Error('中央绿带仅支持未关联存档的平地工程，并须留出栽植高度')
 const width=area.maxX-area.minX+1,depth=area.maxZ-area.minZ+1
 if(Math.min(width,depth)<1||Math.max(width,depth)>1024||width*depth>393216)throw Error(dense)
 if(project.objects.length>32768||project.zones.length>32768||keep.size>512)throw Error(dense)
 const road=project.objects.find(o=>o.id===s.targetId)
 if(s.kind!=='median'||road?.kind!=='road'||road.hidden||!road.network?.vehicles||road.network.connector==='ramp')
  throw Error('中央绿带需要可见且允许机动车通行的分级道路')
 const radius=Math.ceil((road.width+2*road.sidewalk)/2),pad=Math.max(s.spacing,radius+s.setback)
 const clip={minX:area.minX-pad,maxX:area.maxX+pad,minZ:area.minZ-pad,maxZ:area.maxZ+pad,minY:-4096,maxY:4160}
 const w=clip.maxX-clip.minX+1,d=clip.maxZ-clip.minZ+1,n=w*d
 if(!Number.isSafeInteger(n)||n<1||n>1000000||w>1400||d>1400)throw Error(dense)
 const index=(x:number,z:number)=>(z-clip.minZ)*w+x-clip.minX
 const hazards=new Uint8Array(n),occupied=new Uint32Array(n),green=new Uint8Array(n)
 const budget=roadBudget(8_000_000)
 let work=0
 function charge(q=1){
  if((work>>12)!==((work+q)>>12))signal?.throwIfAborted()
  if((work+=q)>8_000_000)throw Error(dense)
 }
 function reserve(b:Bounds){
  if(b.minY>ground+16||b.maxY<ground||!touches(clip,b))return
  const x0=Math.max(clip.minX,b.minX),x1=Math.min(clip.maxX,b.maxX)
  const bits=(1<<(Math.min(ground+16,b.maxY)-ground+1))-(1<<(Math.max(ground,b.minY)-ground))
  for(let z=Math.max(clip.minZ,b.minZ);z<=Math.min(clip.maxZ,b.maxZ);z++){
   charge(x1-x0+1)
   for(let i=index(x0,z);i<=index(x1,z);i++)occupied[i]|=bits
  }
 }
 function reserveItem(o:Item){
  if(s.windowSight&&o.kind==='building'){
   reserve(bounds(o))
   windowRays(o,{...clip,minY:ground,maxY:ground+16},charge,(x,y,z)=>{occupied[index(x,z)]|=1<<(y-ground)})
   return
  }
  if(s.avoidWindows&&o.kind==='building'){
   const b=bounds(o)
   reserve({...b,minX:b.minX-3,minZ:b.minZ-3,maxX:b.maxX+3,maxZ:b.maxZ+3})
   return
  }
  if(o.kind!=='prefab'){reserve(bounds(o));return}
  if(!touches(clip,bounds(o)))return
  charge(o.template.blocks.length/2)
  generate([o],(x,y,z)=>{occupied[index(x,z)]|=1<<(y-ground)},{...clip,minY:ground,maxY:ground+16})
 }
 // Check each road independently so a losing contributor, hidden road
 // or another deck cannot disappear behind the winning surface.
 let cells:GradedCell[]=[]
 for(const o of project.objects){
  if(o.kind!=='road'){reserveItem(o);continue}
  const net=o.network
  charge(o.points.length+(net?.works?.length??0))
  if(!touches(clip,bounds(o)))continue
  budget([o.hidden?{...o,hidden:false}:o],clip)
  if(net){
   if(n*net.crossings.length>32_000_000)throw Error(dense)
   charge(net.spans.length*o.points.length)
   for(const q of net.works??[])if(hit(clip,q.x,q.z))hazards[index(q.x,q.z)]=1
  }
  const actual=gradedCells([o],clip)
  charge(actual.length)
  if(o===road)cells=actual
  else for(const c of actual)hazards[index(c.x,c.z)]=1
 }
 const {length,sectionAt,parts}=sections(road)
 const lanes=new Map<string,{low:number,high:number}>()
 const station=(c:GradedCell)=>sectionAt(c.along)+'/'+Math.round(c.along)
 const along=road.points.length>3?new Float64Array(n):undefined
 const first=road.points[0],last=road.points.at(-1)!
 const ring=first.x===last.x&&first.z===last.z&&first.y===last.y
 for(const c of cells){
  const i=index(c.x,c.z)
  if(c.y!==ground||c.structure!=='ground'||c.crossing||c.junction||c.lamp||c.insetLight)hazards[i]=1
  if(along&&c.y===ground)along[i]=c.along+1
  if(c.kind!=='lane'||c.band===undefined||c.y!==ground)continue
  const id=station(c),range=lanes.get(id)
  if(!range)lanes.set(id,{low:c.band,high:c.band})
  else{range.low=Math.min(range.low,c.band);range.high=Math.max(range.high,c.band)}
 }
 // A self-crossing has a single road ID, so the winning projection can
 // conceal a junction. Reserve the seam between distant stretches too.
 if(along)for(const {x,z} of cells){
  const i=index(x,z)
  if(!along[i])continue
  const distant=(j:number)=>{
   const gap=Math.abs(along[i]-along[j])
   return along[j]&&(ring?Math.min(gap,length-gap):gap)>2*radius+2
  }
  if(i%w&&distant(i-1)||i>=w&&distant(i-w))
   reserve({...clip,minX:x-pad,maxX:x+pad,minZ:z-pad,maxZ:z+pad})
 }
 for(const p of road.network.ports)if(hit(clip,p.x,p.z))hazards[index(p.x,p.z)]=1
 // Dilate junctions, crossings and bridge/tunnel approaches in two passes.
 const near=new Uint8Array(n)
 for(let i=0;i<n;i++)if(hazards[i]){
  const start=i-i%w
  near.fill(1,Math.max(start,i-s.setback),Math.min(start+w,i+s.setback+1))
 }
 for(let i=0;i<n;i++)if(near[i])for(let j=-s.setback;j<=s.setback;j++){
  const k=i+j*w
  if(k>=0&&k<n)hazards[k]=1
 }
 for(const b of project.zones)reserve(b)
 for(const r of project.cityPlans??[])for(const b of r.spec.noBuild)reserve(b)
 for(const r of project.landscapes??[])if(r.spec.kind==='park')reserve(r.area)
 for(const r of project.estates??[]){
  reserve({...clip,...r.spec.estate.boundary})
  for(const b of r.spec.noBuild)reserve(b)
 }
 const gap=s.spacing-2,roots=new Uint8Array(n)
 function markRoot(x:number,z:number){
  for(let a=1-gap;a<gap;a++)for(let b=1-gap;b<gap;b++)
   if(a*a+b*b<gap*gap&&hit(clip,x+a,z+b))roots[index(x+a,z+b)]=1
 }
 for(const o of keep.values()){
  const b=bounds(o)
  reserveItem(o)
  if(o.kind!=='prefab'||!touches(clip,b))continue
  charge(o.template.blocks.length/2)
  generate([o],(x,y,z)=>{
   charge(4*gap*gap)
   markRoot(x,z)
  },{...clip,minY:ground+1,maxY:ground+1})
 }

 // Derive keys from fixed chainage, never from how many plants fit.
 // Query the actual lane samples as well as the declared cross-section.
 type Spot={x:number,z:number,band:number,width:number,score:number}
 const slots=new Map<string,Spot[]>()
 const token=Math.floor(variation(1997,'median-1/'+s.key+'/'+road.id)*4294967296).toString(36)
 const resolve=materialResolver(project.catalog?.blocks)
 let found=false
 for(const c of cells){
  if(c.kind!=='green'||c.band===undefined||c.y!==ground||c.structure!=='ground')continue
  const part=parts[sectionAt(c.along)][c.band],range=lanes.get(station(c))
  if(!part||!range||range.low>=c.band||range.high<=c.band)continue
  const support=resolve(c.state)
  if(!support.support||support.fluid||support.blockEntity)continue
  const {x,z,along}=c,i=index(x,z),band=c.band+1
  green[i]=band
  if(hit(area,x,z))found=true
  const at=s.setback+Math.round((along-s.setback)/s.spacing)*s.spacing
  const offset=Math.abs(c.lateral-part.center)
  if(at<s.setback||at>length-s.setback||Math.abs(along-at)>2.6||offset>.75)continue
  const key='tree-med-'+token+'-'+band+'-'+at
  if(!slots.has(key)){
   if(slots.size>=16384)throw Error(dense)
   slots.set(key,[])
  }
  slots.get(key)!.push({x,z,band,width:part.width,score:Math.abs(along-at)+offset})
 }
 if(!found)throw Error('选区内没有两侧均有机动车道、同高且有支撑的中央 green 绿带')
 const out:PlantResult={items:[],trees:0,shrubs:0,furniture:0,target:0,skipped:[]}
 const budgetCanopy=canopyBudget(out,area,s.coveragePercent,keep,(x,z)=>!!green[index(x,z)],signal)
 const cap=Math.min(256,512-keep.size),preserved=new Set([...keep.keys()].map(slotKey))
 for(const [key,spots] of [...slots].sort(([a],[b])=>a<b?-1:a>b?1:0)){
  signal?.throwIfAborted()
  if(preserved.has(key)||variation(s.seed,'select/'+key)>=s.density/100)continue
  spots.sort((a,b)=>a.score-b.score||a.x-b.x||a.z-b.z)
  // The selected plant can be several cells from its nominal station.
  const anchor=spots.find(p=>hit(area,p.x,p.z))
  if(!anchor)continue
  out.target++
  const seed=Math.floor(variation(s.seed,'shape/'+key)*4294967296)
  let reason='本轮物件数达到上限'
  function place(){
   if(out.items.length>=cap)return
   for(const level of [0,1,2])for(const p of spots){
    charge()
    const {x,z,band}=p,i=index(x,z)
    if(hazards[i]){reason='路口、过街或桥隧退让不足';continue}
    if(occupied[i]&3){reason='保护区或既有物件占用';continue}
    if(level!==2&&p.width<5){reason='绿带过窄';continue}
    if(roots[i]){reason='邻树过近';continue}
    const o=landscapeItem(s,key,'tree',seed,(seed%4)*90,level,x,ground,z,true),b=bounds(o)
    if(b.minY<=ground||b.minY<area.minY||b.maxY>Math.min(area.maxY,319)||
       !hit(area,b.minX,b.minZ)||!hit(area,b.maxX,b.maxZ)){reason='选区或高度不足';continue}
    const footprint:{i:number,bit:number}[]=[]
    let blocked=false
    generate([o],(x,y,z)=>{
     charge()
     const i=index(x,z),bit=1<<(y-ground)
     if(y<=ground||y>ground+16||green[i]!==band||hazards[i]||occupied[i]&(1|bit))blocked=true
     footprint.push({i,bit})
    })
    if(blocked){reason='树冠超出绿带或触及障碍';continue}
    if(level!==2&&budgetCanopy&&!budgetCanopy(o)){reason='绿带树冠覆盖率达到设定值';continue}
    for(const {i,bit} of footprint)occupied[i]|=bit
    markRoot(x,z)
    out.items.push(o)
    if(level===2)out.shrubs++
    else out.trees++
    return level
   }
  }
  const level=place()
  if(level===undefined||level===2)out.skipped.push({key,x:anchor.x,z:anchor.z,reason:(level===2?'改种灌木，':'')+reason})
 }
 return out
}
