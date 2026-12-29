import type {Coord} from '../../world/index.cjs'
import {AIR,buildingGeometry,canonicalState,porchParts} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import type {SamplingContext} from '../agent-sample'
import {bounds,hit,key,terrainHeight,type Bounds,type Chunk} from '../model'
import {districtEntries} from '../district-audit'
import {materialResolver,waterloggedProperty,type MaterialResolver} from '../terrain/properties'
import {supportsTerrain,inspectFoundation} from '../terrain/foundation'
import {createGrid} from '../terrain/grid'
import {natureColumn,tiles} from '../terrain/store'
import {maxEarthwork,supportLayers} from './roads-site'
import type {DistrictSpec,GroundCell,PlanIssue,PlanOptions,Survey,SurveyStats} from './types'

const outside:GroundCell={y:null,water:false,buffer:false,blocked:'超出规划选区'}
const soft=/^minecraft:(grass|short_grass|tall_grass|fern|large_fern|dead_bush|snow|dandelion|poppy|oxeye_daisy|cornflower|azure_bluet)$/
const wet=/^minecraft:(water|kelp|kelp_plant|seagrass|tall_seagrass|bubble_column|ice|frosted_ice)$/
const id=(state:string)=>state.split('[',1)[0]
const water=(state:string)=>wet.test(id(state))||waterloggedProperty.test(state)
const missing=(blocked:string):GroundCell=>({y:null,water:false,buffer:false,blocked})
// A cut on one side can coincide with the maximum uniform fill needed on
// the other. Require intact support below the final bottom of that footing.
const probeDepth=2*maxEarthwork+supportLayers

function usable(chunk:Chunk,cx:number,cz:number){
 return chunk.cx===cx&&chunk.cz===cz&&!chunk.partial&&chunk.palette?.[0]===AIR&&
  chunk.top?.length===256&&chunk.heights?.length===256&&Array.isArray(chunk.sections)&&
  chunk.sections.every(s=>Number.isInteger(s.y)&&s.blocks?.length===4096)&&new Set(chunk.sections.map(s=>s.y)).size===chunk.sections.length
}

// Read the column itself. A height map alone cannot distinguish a shallow
// plant from a roof, an empty column or a foundation over a cave.
function columns(chunk:Chunk,low:number,high:number,resolve:MaterialResolver){
 const sections=new Map(chunk.sections!.map(s=>[s.y,s.blocks]))
 const entities=new Set((chunk.blockEntities??[]).map(p=>(p.z&15)*16+(p.x&15)))
 const natural=chunk.palette.map(s=>typeof s==='string'&&supportsTerrain(resolve(s)))
 return (column:number,scanTo=high):GroundCell=>{
  const at=(y:number)=>sections.get(y>>4)?.[(y&15)*256+column]??0
  let y=chunk.heights[column],state=chunk.palette[at(y)]
  if(y<low||y>high||typeof state!=='string'||!state||isAir(state)||state!==chunk.palette[chunk.top[column]])return missing('地表为空或数据不一致')
  for(let i=0;i<3&&y>low&&soft.test(id(state));i++){
   state=chunk.palette[at(--y)]
   if(typeof state!=='string'||!state||isAir(state))return missing('地表下方无支撑')
  }
  const cell:GroundCell={y,water:water(state),buffer:false}
  if(entities.has(column))cell.blocked='存档中有方块实体'
  else if(cell.water)cell.blocked='水面'
  else if(!natural[at(y)])cell.blocked='存档中有建筑、植被或未知地表'
  else{
   const stop=Math.max(low,Math.min(y-probeDepth,scanTo))
   let bottom=y
   while(bottom>stop&&natural[at(bottom-1)])bottom--
   cell.supportY=bottom
   if(bottom>y-supportLayers)cell.blocked='地基下有空洞、液体或非自然方块'
  }
  return cell
 }
}

// Chebyshev distance also covers the corners of a rectangular footprint.
function distances(cells:GroundCell[],width:number,source:(cell:GroundCell)=>boolean){
 const dist=new Uint16Array(cells.length).fill(65535)
 for(let i=0;i<cells.length;i++){
  if(source(cells[i])){dist[i]=0;continue}
  if(i%width)dist[i]=Math.min(dist[i],dist[i-1]+1)
  if(i>=width)for(let d=-1;d<=1;d++)if(i%width+d>=0&&i%width+d<width)
   dist[i]=Math.min(dist[i],dist[i-width+d]+1)
 }
 for(let i=cells.length-1;i>=0;i--){
  if(i%width<width-1)dist[i]=Math.min(dist[i],dist[i+1]+1)
  if(i+width<cells.length)for(let d=-1;d<=1;d++)if(i%width+d>=0&&i%width+d<width)
   dist[i]=Math.min(dist[i],dist[i+width+d]+1)
 }
 return dist
}

/** Terrain before roads and buildings. Preserve a detailed, bounded window of
 * ground cells and release each group of eight decoded chunks immediately. */
export async function surveySite(ctx:SamplingContext,spec:DistrictSpec,options:PlanOptions={}):Promise<Survey>{
 const {area,waterBuffer}=spec,{project,world}=ctx,{signal,onProgress}=options
 const {objects,patches,zones,catalog,ground}=project,serial=world?.serial
 function check(){
  signal?.throwIfAborted()
  if(ctx.project!==project||ctx.world!==world||ctx.world?.serial!==serial||project.objects!==objects||
     project.zones!==zones||project.patches!==patches||project.catalog!==catalog||project.ground!==ground)
    throw Error('地形读取期间工程或存档发生变化，请重新规划')
 }
 check()
 if(project.world&&!world)throw Error('关联存档离线，请重新关联后规划街区')
 const low=world?.minY??-64,high=world?.maxY??319
 const issues:PlanIssue[]=[]
 const stats:SurveyStats={chunks:0,unknown:0,water:0,buffer:0,protected:0,reserved:0,available:0}
 // The bank can lie just outside the selection, including across a chunk
 // boundary. These detail reads must also be part of the candidate evidence.
 const padded=(d:number)=>({...area,minX:area.minX-d,maxX:area.maxX+d,minZ:area.minZ-d,maxZ:area.maxZ+d})
 const window=padded(waterBuffer)
 const width=window.maxX-window.minX+1,depth=window.maxZ-window.minZ+1
 const index=(x:number,z:number)=>(z-window.minZ)*width+x-window.minX
 const cells=new Array<GroundCell>(width*depth)
 const at=(x:number,z:number)=>hit(area,x,z)?cells[index(x,z)]??outside:outside
 let visits=0
 function visit(b:Bounds,fn:(x:number,z:number,i:number)=>void){
  const left=Math.max(b.minX,window.minX),right=Math.min(b.maxX,window.maxX)
  const top=Math.max(b.minZ,window.minZ),bottom=Math.min(b.maxZ,window.maxZ)
  if(left>right||top>bottom)return
  if((visits+=(right-left+1)*(bottom-top+1))>16_000_000)throw Error('选区内重叠地形或保护范围过多，请缩小范围后重试')
  for(let z=top;z<=bottom;z++)for(let x=left;x<=right;x++)fn(x,z,index(x,z))
 }
 const nearby=ctx.index.query(padded(Math.max(4,waterBuffer)))
 const resolve=materialResolver(catalog?.blocks)
 // Mark sparse edited columns only. A biome change, or an empty margin of
 // a brush's selection, must not invalidate the old ground under it.
 const affected=new Uint8Array(cells.length)
 for(const o of nearby)if(o.kind==='terrain'&&o.nature&&!o.hidden){
  for(const {cx,cz,columns:data} of tiles(o.nature,window)){
   for(let i=0;i<256;i++)if(data[i]!==data[i+1]){
    const x=cx*16+(i&15),z=cz*16+(i>>4)
    if(hit(window,x,z))affected[index(x,z)]=1
   }
  }
 }
 const sources=world?new Map<string,Chunk>():undefined
 const grid=affected.includes(1)?createGrid({...project,objects:nearby.filter(o=>o.kind==='terrain')},
  window,sources,{minY:low,maxY:high}):undefined
 function measure(x:number,z:number,i:number,base:GroundCell){
  cells[i]=grid&&affected[i]?inspectFoundation(grid,x,z,base,resolve,probeDepth,supportLayers):base
 }
 // Deep heightfield cuts can expose levels below the usual six-layer
 // road probe. Read those columns before releasing their source chunks.
 let scanTo:Int16Array|undefined
 if(world)for(const o of nearby)if(o.kind==='terrain'&&!o.hidden&&!o.nature){
  const limit=Math.max(low,Math.min(o.min-probeDepth,o.y-1))
  const floors=scanTo??=new Int16Array(cells.length).fill(high)
  visit(bounds(o),(_x,_z,i)=>{floors[i]=Math.min(floors[i],limit)})
 }
 if(!world){
  visit(window,(x,z,i)=>measure(x,z,i,{y:ground,supportY:low,water:false,buffer:false}))
  onProgress?.('读取平地',1,1)
 }else{
  const coords:Coord[]=[]
  for(let cz=window.minZ>>4;cz<=window.maxZ>>4;cz++)for(let cx=window.minX>>4;cx<=window.maxX>>4;cx++)coords.push([cx,cz])
  stats.chunks=((area.maxX>>4)-(area.minX>>4)+1)*((area.maxZ>>4)-(area.minZ>>4)+1)
  onProgress?.('精读地形',0,coords.length)
  for(let start=0;start<coords.length;start+=8){
   check()
   const group=coords.slice(start,start+8)
   const chunks=await ctx.readChunks(group,true).catch(()=>[])
   check()
   for(const [j,[cx,cz]] of group.entries()){
    const raw=chunks[j],left=cx*16,top=cz*16
    const rect={...area,minX:left,minZ:top,maxX:left+15,maxZ:top+15}
    if(!raw||'error' in raw||!usable(raw,cx,cz)){
     const reason=raw&&'partial' in raw&&raw.partial?'区块未完整生成':'区块缺失或无法读取'
     if(left<=area.maxX&&left+15>=area.minX&&top<=area.maxZ&&top+15>=area.minZ)
      issues.push({level:'warning',code:'UNKNOWN_CHUNK',message:reason+' ('+cx+', '+cz+')，已避开',
       point:{x:Math.max(left,area.minX),y:ground,z:Math.max(top,area.minZ)}})
     visit(rect,(_x,_z,i)=>{cells[i]=missing(reason)})
     continue
    }
    const chunk=patches.length?structuredClone(raw):raw
    if(chunk!==raw)ctx.restore(chunk)
    const read=columns(chunk,low,high,resolve)
    if(grid)sources!.set(key(cx,cz),chunk)
    visit(rect,(x,z,i)=>measure(x,z,i,read((z&15)*16+(x&15),scanTo?.[i])))
    if(grid)sources!.delete(key(cx,cz))
   }
   onProgress?.('精读地形',start+group.length,coords.length)
  }
 }
 check()
 const keep=new Set(spec.keepIds),protectedCells=new Uint8Array(cells.length)
 for(const b of zones){
  // Export masks protected cells even when the visible surface is above
  // the mask. A lower protected air gap would interrupt a designed fill.
  if(b.maxY<area.minY||b.minY>area.maxY){
   if(b.maxY>=low&&b.minY<=high)visit(b,(_x,_z,i)=>{
    const cell=cells[i]
    if(cell.y!==null&&(b.maxY<area.minY?cell.y<b.maxY:cell.y>=b.minY))
     cell.blocked??='地形挖填跨过保护区，不能确认连续支撑'
   })
   continue
  }
  visit(b,(_x,_z,i)=>{protectedCells[i]=1})
 }
 for(const o of nearby){
  if(o.kind!=='terrain'||o.hidden||o.nature)continue
  const material=canonicalState(o.material),wetSurface=water(material)
  const solid=supportsTerrain(resolve(material),true)
  visit(bounds(o),(x,z,i)=>{
   const c=cells[i]
   if(affected[i]||c.y===null||protectedCells[i]||c.water)return
   const y=terrainHeight(o,x,z),bottom=Math.min(y,o.y),end=Math.max(y,o.y,o.water?o.sea:o.min)
   // Match the exact vertical interval emitted by model.design. A layer
   // wholly below the surface can still hollow out the supporting soil.
   if(c.y>end){
    if(c.supportY!==undefined&&end>=c.supportY&&(end>y||!solid)){
     c.supportY=end+1
     if(c.supportY>c.y-supportLayers)c.blocked??='地形下方有空洞或非承重材料'
    }
    return
   }
   if(wetSurface||o.water&&y<o.sea){
    cells[i]={y:o.water?Math.max(o.sea,y):y,water:true,buffer:false,blocked:c.blocked??'水面'}
    return
   }
   if(c.blocked)return
   const floating=bottom>c.y+1
   c.y=y
   if(!solid)c.blocked='设计地形为植被、液体或未知承重材料'
   else if(floating||c.supportY===undefined||c.supportY>Math.min(y-supportLayers,bottom-1))
    c.blocked='设计地形悬空或下方缺少连续支撑'
   if(c.blocked)delete c.supportY
  })
 }
 for(const b of spec.noBuild)if(b.maxY>=area.minY&&b.minY<=area.maxY)visit(b,(_x,_z,i)=>{protectedCells[i]=1})
 for(const o of nearby){
  if(o.kind==='road'||o.kind==='terrain'&&!keep.has(o.id)&&!o.locked)continue
  const reason=o.locked?'锁定对象':o.hidden?'隐藏对象':'保留对象'
  const footprint=o.kind==='building'?buildingGeometry(o):undefined
  visit(bounds(o),(x,z,i)=>{
   if(footprint&&!footprint.contains(x-o.x,z-o.z))return
   if(o.kind==='terrain'&&o.nature&&!natureColumn(o,x,z))return
   cells[i].blocked??=reason+'「'+o.name+'」'
  })
  if(o.kind==='building'&&o.entranceDesign){
   for(const part of porchParts(o))visit(part,(_x,_z,i)=>{cells[i].blocked??='原有建筑入口'})
  }else if(o.kind==='building')for(const {door,outside:entry} of districtEntries(o)){
   const dx=entry.x-door.x,dz=entry.z-door.z
   for(let k=1;k<=4;k++){
    const x=door.x+k*dx,z=door.z+k*dz
    if(hit(area,x,z))cells[index(x,z)].blocked??='原有建筑入口'
   }
  }
 }
 const dist=waterBuffer&&cells.some(c=>c.water)?distances(cells,width,c=>c.water):undefined
 const unknown=waterBuffer&&cells.some(c=>c.y===null)?distances(cells,width,c=>c.y===null):undefined
 let uncertain=0,first:PlanIssue['point']
 // Only the original selection contributes to totals or buildable space.
 visit(area,(x,z,i)=>{
  const cell=cells[i]
  if(cell.water)stats.water++
  else if(dist&&dist[i]<=waterBuffer){cell.buffer=true;cell.blocked??='河岸退避带';stats.buffer++}
  else if(unknown&&unknown[i]<=waterBuffer&&cell.y!==null&&!cell.blocked&&!protectedCells[i]){
   first??={x,y:cell.y,z}
   uncertain++
   cell.blocked='水岸退避范围内有未知地形'
  }
  if(protectedCells[i]){cell.blocked='保护区或禁建范围';stats.protected++}
  if(cell.y===null)stats.unknown++
  else if(cell.y<Math.max(low,area.minY)||cell.y>Math.min(high,area.maxY))cell.blocked??='地表标高超出选区'
  if(!cell.blocked)stats.available++
  else if(!protectedCells[i]&&!cell.water&&!cell.buffer&&cell.y!==null)stats.reserved++
 })
 if(first)issues.push({level:'warning',code:'UNKNOWN_BANK',point:first,
  message:'水岸退避范围涉及未知地形，已避开 '+uncertain+' 格。请补读区块后重新规划'})
 check()
 return {at,issues,stats}
}
