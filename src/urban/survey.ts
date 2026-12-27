import type {Coord} from '../../world/index.cjs'
import {AIR} from '../../engine/index.ts'
import {isAir} from '../../engine/states.ts'
import type {SamplingContext} from '../agent-sample'
import {bounds,hit,terrainHeight,type Bounds,type Chunk} from '../model'
import {districtEntries} from '../district-audit'
import type {DistrictSpec,GroundCell,PlanIssue,PlanOptions,Survey,SurveyStats} from './types'

const outside:GroundCell={y:null,water:false,buffer:false,blocked:'超出规划选区'}
const soil=/^minecraft:(grass_block|dirt|rooted_dirt|coarse_dirt|podzol|mycelium|stone|deepslate|tuff|gravel|clay|sand|red_sand|sandstone|red_sandstone|granite|diorite|andesite|mud|calcite|moss_block|snow_block|terracotta|[a-z_]+_terracotta|netherrack|end_stone|bedrock)$/
const soft=/^minecraft:(grass|short_grass|tall_grass|fern|large_fern|dead_bush|snow|dandelion|poppy|oxeye_daisy|cornflower|azure_bluet)$/
const wet=/^minecraft:(water|kelp|kelp_plant|seagrass|tall_seagrass|bubble_column|ice|frosted_ice)$/
const id=(state:string)=>state.split('[',1)[0]
const water=(state:string)=>wet.test(id(state))||state.includes('waterlogged=true')
const missing=(blocked:string):GroundCell=>({y:null,water:false,buffer:false,blocked})

function usable(chunk:Chunk,cx:number,cz:number){
 return chunk.cx===cx&&chunk.cz===cz&&!chunk.partial&&chunk.palette?.[0]===AIR&&
  chunk.top?.length===256&&chunk.heights?.length===256&&Array.isArray(chunk.sections)&&
  chunk.sections.every(s=>Number.isInteger(s.y)&&s.blocks?.length===4096)&&new Set(chunk.sections.map(s=>s.y)).size===chunk.sections.length
}

// Read the column itself. A height map alone cannot distinguish a shallow
// plant from a roof, an empty column or a foundation over a cave.
function columns(chunk:Chunk,low:number,high:number){
 const sections=new Map(chunk.sections!.map(s=>[s.y,s.blocks]))
 const entities=new Set((chunk.blockEntities??[]).map(p=>(p.z&15)*16+(p.x&15)))
 return (column:number):GroundCell=>{
  const at=(y:number)=>chunk.palette[sections.get(y>>4)?.[(y&15)*256+column]??0]
  let y=chunk.heights[column],state=at(y)
  if(y<low||y>high||!state||isAir(state)||state!==chunk.palette[chunk.top[column]])return missing('地表为空或数据不一致')
  for(let i=0;i<3&&y>low&&soft.test(id(state));i++){
   state=at(--y)
   if(!state||isAir(state))return missing('地表下方无支撑')
  }
  const cell:GroundCell={y,water:water(state),buffer:false}
  if(entities.has(column))cell.blocked='存档中有方块实体'
  else if(cell.water)cell.blocked='水面'
  else if(!soil.test(id(state)))cell.blocked='存档中有建筑、植被或未知地表'
  else for(let h=y-1;h>=y-2;h--){
   const base=at(h)
   if(h<low||!base||!soil.test(id(base))){
    cell.blocked='地基下有空洞、液体或非自然方块'
    break
   }
  }
  return cell
 }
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
 const width=area.maxX-area.minX+1,depth=area.maxZ-area.minZ+1
 const index=(x:number,z:number)=>(z-area.minZ)*width+x-area.minX
 const cells=new Array<GroundCell>(width*depth)
 const at=(x:number,z:number)=>hit(area,x,z)?cells[index(x,z)]??outside:outside
 let visits=0
 function visit(b:Bounds,fn:(x:number,z:number,i:number)=>void){
  const left=Math.max(b.minX,area.minX),right=Math.min(b.maxX,area.maxX)
  const top=Math.max(b.minZ,area.minZ),bottom=Math.min(b.maxZ,area.maxZ)
  if(left>right||top>bottom)return
  if((visits+=(right-left+1)*(bottom-top+1))>16_000_000)throw Error('选区内重叠地形或保护范围过多，请缩小范围后重试')
  for(let z=top;z<=bottom;z++)for(let x=left;x<=right;x++)fn(x,z,index(x,z))
 }
 if(!world){
  visit(area,(_x,_z,i)=>{cells[i]={y:ground,water:false,buffer:false}})
  onProgress?.('读取平地',1,1)
 }else{
  const coords:Coord[]=[]
  for(let cz=area.minZ>>4;cz<=area.maxZ>>4;cz++)for(let cx=area.minX>>4;cx<=area.maxX>>4;cx++)coords.push([cx,cz])
  stats.chunks=coords.length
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
     issues.push({level:'warning',code:'UNKNOWN_CHUNK',message:reason+' ('+cx+', '+cz+')，已避开',
      point:{x:Math.max(left,area.minX),y:ground,z:Math.max(top,area.minZ)}})
     visit(rect,(_x,_z,i)=>{cells[i]=missing(reason)})
     continue
    }
    const chunk=patches.length?structuredClone(raw):raw
    if(chunk!==raw)ctx.restore(chunk)
    const read=columns(chunk,low,high)
    visit(rect,(x,z,i)=>{cells[i]=read((z&15)*16+(x&15))})
   }
   onProgress?.('精读地形',start+group.length,coords.length)
  }
 }
 check()
 const nearby=ctx.index.query({...area,minX:area.minX-4,maxX:area.maxX+4,minZ:area.minZ-4,maxZ:area.maxZ+4})
 const keep=new Set(spec.keepIds),protectedCells=new Uint8Array(cells.length)
 for(const b of [...zones,...spec.noBuild]){
  if(b.maxY<area.minY||b.minY>area.maxY)continue
  visit(b,(_x,_z,i)=>{protectedCells[i]=1})
 }
 for(const o of nearby){
  if(o.kind!=='terrain'||o.hidden)continue
  visit(bounds(o),(x,z,i)=>{
   const c=cells[i]
   if(c.y===null||protectedCells[i]||c.blocked&&c.blocked!=='水面')return
   const y=terrainHeight(o,x,z),isWet=o.water&&y<o.sea||water(o.material)
   // A design layer cannot erase a taller surface above its write range.
   if(c.y>Math.max(y,o.y,o.water?o.sea:o.min))return
   cells[i]={y:isWet?Math.max(o.sea,y):y,water:isWet,buffer:false,blocked:isWet?'水面':undefined}
  })
 }
 for(const o of nearby){
  if(o.kind==='road'||o.kind==='terrain'&&!keep.has(o.id)&&!o.locked)continue
  const reason=o.locked?'锁定对象':o.hidden?'隐藏对象':'保留对象'
  visit(bounds(o),(_x,_z,i)=>{cells[i].blocked??=reason+'「'+o.name+'」'})
  if(o.kind==='building')for(const {door,outside:entry} of districtEntries(o)){
   const dx=entry.x-door.x,dz=entry.z-door.z
   for(let k=1;k<=4;k++){
    const x=door.x+k*dx,z=door.z+k*dz
    if(hit(area,x,z))cells[index(x,z)].blocked??='原有建筑入口'
   }
  }
 }
 // Chebyshev distance via two linear passes. A diagonal bank needs the same
 // corner clearance as a rectangular building footprint.
 const dist=new Uint16Array(cells.length).fill(65535)
 for(let i=0;i<cells.length;i++){
  if(cells[i].water){dist[i]=0;stats.water++;continue}
  if(!waterBuffer)continue
  if(i%width)dist[i]=Math.min(dist[i],dist[i-1]+1)
  if(i>=width)for(let d=-1;d<=1;d++)if(i%width+d>=0&&i%width+d<width)
   dist[i]=Math.min(dist[i],dist[i-width+d]+1)
 }
 for(let i=cells.length-1;i>=0;i--){
  const cell=cells[i]
  if(waterBuffer){
   if(i%width<width-1)dist[i]=Math.min(dist[i],dist[i+1]+1)
   if(i+width<cells.length)for(let d=-1;d<=1;d++)if(i%width+d>=0&&i%width+d<width)
    dist[i]=Math.min(dist[i],dist[i+width+d]+1)
   if(!cell.water&&dist[i]<=waterBuffer){cell.buffer=true;cell.blocked??='河岸退避带';stats.buffer++}
  }
  if(protectedCells[i]){cell.blocked='保护区或禁建范围';stats.protected++}
  if(cell.y===null)stats.unknown++
  else if(cell.y<Math.max(low,area.minY)||cell.y>Math.min(high,area.maxY))cell.blocked??='地表标高超出选区'
  if(!cell.blocked)stats.available++
  else if(!protectedCells[i]&&!cell.water&&!cell.buffer&&cell.y!==null)stats.reserved++
 }
 check()
 return {at,issues,stats}
}
