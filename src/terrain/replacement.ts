import type {SamplingContext} from '../agent-sample'
import {buildingGroundY,buildingRegions,buildingEntries} from '../../engine/index.ts'
import {bounds,key,type Bounds,type Item,type Terrain} from '../model'
import {districtCandidate} from '../district-candidate'
import {readGrid} from './inspect'
import {materialResolver} from './properties'
import {verifyWater} from '../city/land-water'
import type {PlanIssue,PlanOptions} from '../urban/types'
import type {NatureChunk,NatureLayer,TerrainGrid} from './types'

export interface ReplacementStats {
 before:number
 after:number
 recipeBefore?:number
 recipeAfter?:number
 changedColumns:number
 changedBlocks:number
 surfaceColumns:number
 neighbourhood:number
 foundations:number
 entrances:number
 waterways:number
 first?:{x:number,y:number,z:number}
}
const recipeVersion=(n:NatureLayer)=>(n.parameters.recipe as {revision?:number}|undefined)?.revision
const frame=(low:number,high:number)=>({min:low,max:high})
type Span=ReturnType<typeof frame>
type DeltaTile={x:number,z:number,cells:(Span|undefined)[],around:Uint8Array}

/** Compare overlay to overlay. Palette indices and run boundaries are
 * private to a tile. An omitted run exposes the actual underlying state. */
export function compareReplacement(base:TerrainGrid,old:NatureLayer,next:NatureLayer,options:PlanOptions={}){
 const stats:ReplacementStats={before:old.revision,after:next.revision,
  recipeBefore:recipeVersion(old),recipeAfter:recipeVersion(next),
  changedColumns:0,changedBlocks:0,surfaceColumns:0,neighbourhood:0,foundations:0,entrances:0,waterways:0}
 const tiles=new Map<string,DeltaTile>()
 function tile(x:number,z:number){
  const k=key(x>>4,z>>4)
  let t=tiles.get(k)
  if(!t){
   t={x:x&~15,z:z&~15,cells:new Array(256),around:new Uint8Array(256)}
   tiles.set(k,t)
  }
  return t
 }
 const at=(x:number,z:number)=>(z&15)*16+(x&15)
 function compare(a?:NatureChunk,b?:NatureChunk){
  const {cx,cz}=(a??b)!
  const old=a?.columns,now=b?.columns
  for(let i=0;i<256;i++){
   const x=cx*16+(i&15),z=cz*16+(i>>4)
   const end=old?.[i+1]??0,last=now?.[i+1]??0
   let j=(old?.[i]??0)+3,k=(now?.[i]??0)+3
   if(j>=end&&k>=last)continue
   const surface=j>=end||k>=last||old![j-3]!==now![k-3]||old![j-2]!==now![k-2]||old![j-1]!==now![k-1]
   let low=Infinity,high=-Infinity
   function change(lo:number,hi:number){
    low=Math.min(low,lo);high=Math.max(high,hi)
    stats.changedBlocks+=hi-lo+1
   }
   let y=Math.min(j<end?old![j]:Infinity,k<last?now![k]:Infinity)
   while(j<end||k<last){
    const left=j<end&&old![j]<=y,right=k<last&&now![k]<=y
    const top=Math.min(j>=end?Infinity:left?old![j+1]:old![j]-1,
     k>=last?Infinity:right?now![k+1]:now![k]-1)
    const from=left?a!.palette[old![j+2]]:undefined,to=right?b!.palette[now![k+2]]:undefined
    if(from!==to){
     if(left&&right)change(y,top)
     else for(let v=y;v<=top;v++)if(base.block(x,v,z)!==(from??to))change(v,v)
    }
    if(left&&top===old![j+1])j+=4
    if(right&&top===now![k+1])k+=4
    y=top+1
   }
   if(surface){
    stats.surfaceColumns++
    if(low>high){low=Math.min(oldLayer.minY,newLayer.minY);high=Math.max(oldLayer.maxY,newLayer.maxY)}
   }
   if(low>high)continue
   tile(x,z).cells[i]=frame(low,high)
   stats.first??={x,y:low,z}
   stats.changedColumns++
   for(let u=x-1;u<=x+1;u++)for(let v=z-1;v<=z+1;v++){
    const nearby=tile(u,v).around,n=at(u,v)
    if(!nearby[n]){nearby[n]=1;stats.neighbourhood++}
   }
  }
 }
 const oldLayer=old.area,newLayer=next.area
 const newer=new Map(next.chunks.map(t=>[key(t.cx,t.cz),t]))
 let done=0
 // A tile present in both revisions is compared exactly once.
 const total=old.chunks.reduce((n,t)=>n+Number(!newer.has(key(t.cx,t.cz))),newer.size)
 const report=()=>{
  done++
  if(done===1||done%64===0||done===total)options.onProgress?.('比较新旧地层与相邻列',done,total)
  options.signal?.throwIfAborted()
 }
 options.signal?.throwIfAborted()
 for(const t of old.chunks){
  const k=key(t.cx,t.cz)
  compare(t,newer.get(k))
  newer.delete(k)
  report()
 }
 for(const t of newer.values()){compare(undefined,t);report()}
 function near(b:Bounds,pad=1){
  const x0=b.minX-pad,x1=b.maxX+pad,z0=b.minZ-pad,z1=b.maxZ+pad
  if(x0===x1&&z0===z1){
   const span=tiles.get(key(x0>>4,z0>>4))?.cells[at(x0,z0)]
   return !!span&&span.max>=b.minY&&span.min<=b.maxY
  }
  for(const t of tiles.values()){
   if(t.x>x1||t.x+15<x0||t.z>z1||t.z+15<z0)continue
   for(let z=Math.max(z0,t.z);z<=Math.min(z1,t.z+15);z++)
    for(let x=Math.max(x0,t.x);x<=Math.min(x1,t.x+15);x++){
     const span=t.cells[at(x,z)]
     if(span&&span.max>=b.minY&&span.min<=b.maxY)return true
    }
  }
  return false
 }
 return {stats,near}
}

/** Restrict the access audit to the exact volume used by district-audit.
 * A connected water body is always reviewed as a whole when touched. */
export async function reviewReplacement(ctx:SamplingContext,objects:Item[],base:TerrainGrid,old:Terrain,next:Terrain,
 issues:PlanIssue[],options:PlanOptions={}){
 const {stats,near}=compareReplacement(base,old.nature!,next.nature!,options)
 const after=districtCandidate(ctx,objects),entries=new Set<string>()
 if(!stats.changedColumns)return {stats,entries}
 const resolve=materialResolver(ctx.project.catalog?.blocks)
 for(const o of objects){
  options.signal?.throwIfAborted()
  if(o.kind!=='building'||o.hidden)continue
  const b=bounds(o)
  if(buildingEntries(o).some(e=>e.lanes.some(({x,z,dx,dz})=>near({
   minX:x+dx,maxX:x+dx,minY:Math.min(o.y-4,buildingGroundY(o)-1),maxY:o.y+6,minZ:z+dz,maxZ:z+dz},16))))entries.add(o.id)
  const ground=buildingGroundY(o),feet={...b,minY:ground-1,maxY:ground}
  if(!near(feet))continue
  stats.foundations++
  const before=await readGrid(ctx,feet,options,0),now=await readGrid(after,feet,options,0)
  check:for(const b of buildingRegions(o))for(let z=b.minZ;z<=b.maxZ;z++)for(let x=b.minX;x<=b.maxX;x++){
   if(!near({...feet,minX:x,maxX:x,minZ:z,maxZ:z},0))continue
   for(let y=ground-1;y<=ground;y++){
    const a=before.block(x,y,z),v=now.block(x,y,z)
    if(a===v||a!==undefined&&!resolve(a).support||v!==undefined&&resolve(v).support)continue
    issues.push({code:'SOURCE_FOOTING',level:'error',id:o.id,point:{x,y,z},
     message:'地层重算会移除或无法核实「'+o.name+'」的地基支撑'})
    break check
   }
  }
 }
 stats.entrances=entries.size
 for(const plan of ctx.project.cityPlans??[]){
  const {city,area}=plan.spec
  if(city.source?.id!==old.id||city.water==='none'||!near(area))continue
  const ids=new Set(plan.links.map(l=>l.id))
  const original=districtCandidate(ctx,ctx.project.objects.filter(o=>!ids.has(o.id)))
  const spec={...plan.spec,seed:plan.defaults?.seed??plan.spec.seed}
  stats.waterways++
  issues.push(...await verifyWater(original,after,spec,options))
 }
 return {stats,entries}
}
