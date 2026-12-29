import {AIR,buildingGeometry,clipBounds,inBounds,type Emit,type RoadSurface} from '../engine/index.ts'
import {roadBudget,type SamplingContext} from './agent-sample'
import {groundBlock} from './eyedropper'
import {bounds,design,dims,key,touches,type Bounds,type Chunk,type Point,type Road} from './model'
import type {BlockInfo} from './registry'
import {materialResolver} from './terrain/properties'
import {canWalk,walkConflict,type WalkConflict} from './transport/graph-access'

export interface DistrictCell {
 state:string|null
 source:'unknown'|'flat'|'world'|'restored'|'design'
 objectId?:string
 previousId?:string
 baseUnknown?:boolean
 protected?:boolean
 blockEntity?:boolean
}
const missing:DistrictCell={state:null,source:'unknown'}
export class SearchLimit extends Error {}

/** A mixed raster tile also supplies a detailed cell for ordinary roads.
 * The owner determines road type, and a crossing alone is never a goal. */
export function districtRoadAccess(s:RoadSurface,roads:ReadonlyMap<string,Road>):'target'|'through'|WalkConflict{
 const road=roads.get(s.roadId),c=s.cell
 if(!road)return {code:'UNKNOWN_ROAD',id:s.roadId}
 if(c){
  const conflict=walkConflict(road,c,roads)
  if(conflict)return conflict
 }
 if(!road.network)return s.kind==='sidewalk'&&!c?.lamp?'target':'through'
 if(!c)return {code:'UNKNOWN_ROAD',id:road.id}
 const path=c.kind==='sidewalk'||c.kind==='path'||c.kind==='shared'
 if(!canWalk(road)||!path&&!c.crossing)return {code:'ACCESS_FORBIDDEN',id:road.id}
 return path&&!c.lamp?'target':'through'
}

/** Each entrance gets its own small vertical window, never a union of distant
 * sites. Equal terrain and palette samples share immutable cell records. */
export class DistrictGrid {
 readonly cells:DistrictCell[]
 readonly sidewalks:RoadSurface[]=[]
 readonly restricted=new Map<number,WalkConflict&{owner:string}>()
 readonly unverifiedRoads:RoadSurface[]=[]
 readonly interior:Uint8Array
 missingAt?:Point
 get incomplete(){return !!this.missingAt||this.unverifiedRoads.length>0}
 private width:number
 private depth:number
 constructor(readonly box:Bounds,readonly blocks?:BlockInfo[]){
  const [w,h,d]=dims(box)
  this.width=w;this.depth=d
  this.cells=new Array(w*h*d).fill(missing)
  this.interior=new Uint8Array(w*h*d)
 }
 index(x:number,y:number,z:number){
  return ((y-this.box.minY)*this.depth+z-this.box.minZ)*this.width+x-this.box.minX
 }
 get(x:number,y:number,z:number){
  return inBounds(this.box,x,y,z)?this.cells[this.index(x,y,z)]:missing
 }
}

type Batch={cx:number,cz:number,grids:DistrictGrid[]}
type Stats={chunks:number,missingChunks:number,samples:number,visited:number,writes:number,candidates:number}

export function districtSampler(vp:SamplingContext,signal?:AbortSignal){
 const {project,world}=vp,serial=world?.serial
 const {objects,ground,zones,patches,catalog,world:link}=project
 const stats:Stats={chunks:0,missingChunks:0,samples:0,visited:0,writes:0,candidates:0}
 const charge=roadBudget(),resolve=materialResolver(catalog?.blocks)
 let slice=performance.now()
 function check(){
  signal?.throwIfAborted()
  if((vp as SamplingContext&{original?:boolean}).original)throw Error('当前显示原存档，请先切回设计视图')
  if(vp.project!==project||vp.world!==world||vp.world?.serial!==serial||project.objects!==objects||
     project.ground!==ground||project.zones!==zones||project.patches!==patches||project.catalog!==catalog||project.world!==link)
   throw Error('巡检期间工程或存档已变化，请重新巡检')
  if(project.world&&!world)throw Error('存档离线，请先重新关联存档再巡检')
 }
 async function pause(){
  check()
  if(performance.now()-slice<6)return
  // Yield to pending IPC promptly in Node, even with coarse OS timers.
  await new Promise<void>(resolve=>{
   if(typeof setImmediate==='function')setImmediate(resolve)
   else setTimeout(resolve,0)
  })
  check()
  slice=performance.now()
 }
 check()
 const roads=new Map<string,Road>()
 for(const o of objects)if(o.kind==='road'&&!o.hidden)roads.set(o.id,o)

 function populate(c:Chunk,grids:DistrictGrid[]){
  // History restoration is destructive. Isolate it even for providers that
  // reuse their decoded chunks, and keep no detailed chunks between batches.
  const restored=patches.length?structuredClone(c):c
  if(restored!==c)vp.restore(restored)
  const original=new Map(c.sections!.map(s=>[s.y,s.blocks]))
  const sections=new Map(restored.sections!.map(s=>[s.y,s.blocks]))
  const palette:DistrictCell[]=c.palette.map(state=>({state,source:'world'}))
  const air:DistrictCell={state:AIR,source:'world'}
  let damaged=false
  for(const g of grids){
   const b=g.box,left=Math.max(b.minX,c.cx*16),right=Math.min(b.maxX,c.cx*16+15)
   for(let y=b.minY;y<=b.maxY;y++){
    if(y<world!.minY||y>world!.maxY){
     g.missingAt??={x:left,y,z:Math.max(b.minZ,c.cz*16)}
     continue
    }
    const before=original.get(y>>4),after=sections.get(y>>4)
    for(let z=Math.max(b.minZ,c.cz*16);z<=Math.min(b.maxZ,c.cz*16+15);z++){
     let i=g.index(left,y,z),j=(y&15)*256+(z&15)*16+(left&15)
     for(let x=left;x<=right;x++,i++,j++){
      const cell=before?palette[before[j]]:air
      const state=after?restored.palette[after[j]]:AIR
      if(!cell?.state||typeof cell.state!=='string'||!state||typeof state!=='string'){
       damaged=true
       g.missingAt??={x,y,z}
       continue
      }
      g.cells[i]=cell.state===state?cell:{source:'restored',state}
     }
    }
   }
   for(const {x,y,z} of c.blockEntities??[])if(inBounds(b,x,y,z)){
    const i=g.index(x,y,z)
    g.cells[i]={...g.cells[i],blockEntity:true}
   }
  }
  if(damaged)stats.missingChunks++
 }

 async function sample(boxes:(Bounds|null)[]){
  const chunks=new Map<string,Batch>()
  const grids=boxes.map(b=>{
   if(!b)return
   const [w,h,d]=dims(b)
   if(stats.samples+w*h*d>500000)return
   if(world){
    const local:Batch[]=[]
    let added=0
    for(let cz=b.minZ>>4;cz<=b.maxZ>>4;cz++)for(let cx=b.minX>>4;cx<=b.maxX>>4;cx++){
     const existing=chunks.get(key(cx,cz))
     if(!existing)added++
     local.push(existing??{cx,cz,grids:[]})
    }
    if(chunks.size+added>128)return
    const grid=new DistrictGrid(b,catalog?.blocks)
    for(const c of local){c.grids.push(grid);chunks.set(key(c.cx,c.cz),c)}
    stats.samples+=grid.cells.length
    return grid
   }
   const grid=new DistrictGrid(b,catalog?.blocks)
   for(let y=b.minY,i=0;y<=b.maxY;y++,i+=w*d)
    grid.cells.fill({state:groundBlock(ground,y),source:'flat'},i,i+w*d)
   stats.samples+=grid.cells.length
   return grid
  })
  const batches=[...chunks.values()]
  for(let i=0;i<batches.length;i+=8){
   check()
   const group=batches.slice(i,i+8)
   stats.chunks+=group.length
   const data=await vp.readChunks(group.map(({cx,cz})=>[cx,cz]),true).catch(()=>[])
   check()
   for(const [j,{cx,cz,grids}] of group.entries()){
    const c=data[j]
    if(!c||'error' in c||c.partial||c.cx!==cx||c.cz!==cz||!Array.isArray(c.sections)||
       !Array.isArray(c.palette)||c.palette[0]!==AIR||c.sections.some(s=>!Number.isInteger(s?.y)||s.blocks?.length!==4096)||
       new Set(c.sections.map(s=>s.y)).size!==c.sections.length){
     stats.missingChunks++
     for(const g of grids)g.missingAt??={x:Math.max(g.box.minX,cx*16),y:g.box.minY,z:Math.max(g.box.minZ,cz*16)}
    }else populate(c,grids)
    await pause()
   }
  }
  return grids
 }

 let zoneWork=0
 async function overlay(g:DistrictGrid,trace?:ReadonlySet<string>){
  const b=g.box
  // A later write can replace even an identical block. Keep the original
  // footprint of requested path owners without storing a full edit history.
  const footprint=new Set<number>()
  for(const zone of zones){
   if(!touches(zone,b))continue
   const a=clipBounds(zone,b)
   for(let y=a.minY;y<=a.maxY;y++)for(let z=a.minZ;z<=a.maxZ;z++){
    if((zoneWork+=a.maxX-a.minX+1)>2_000_000)throw new SearchLimit()
    for(let i=g.index(a.minX,y,z);i<=g.index(a.maxX,y,z);i++)
     if(!g.cells[i].protected)g.cells[i]={...g.cells[i],protected:true}
   }
   await pause()
  }
  let owner=''
  // A generated wall or floor can cover thousands of positions with the
  // same material and owner. Allocate separate records only for exceptions.
  const states=new Map<string,DistrictCell>()
  const emit:Emit=(x,y,z,raw)=>{
   if(stats.writes>=500000)throw new SearchLimit()
   stats.writes++
   const i=g.index(x,y,z),old=g.cells[i]
   if(trace?.has(owner))footprint.add(i)
   if(old.protected)return
   let cell=states.get(raw)
   if(!cell||cell.objectId!==owner){
    const {state,blockEntity}=resolve(raw)
    cell={source:'design',objectId:owner,state}
    if(blockEntity)cell.blockEntity=true
    states.set(raw,cell)
   }
   if(old.source==='unknown'||old.baseUnknown)cell={...cell,baseUnknown:true}
   if(old.blockEntity&&!cell.blockEntity)cell={...cell,blockEntity:true}
   if(old.objectId&&old.objectId!==owner&&old.state!==cell.state)cell={...cell,previousId:old.objectId}
   g.cells[i]=cell
  }
  emit.source=id=>{owner=id}
  emit.roadSurface=s=>{
   const access=districtRoadAccess(s,roads)
   if(access==='target')g.sidewalks.push(s)
   if(typeof access==='string')return
   g.restricted.set(g.index(s.x,s.y,s.z),{owner:s.roadId,...access})
   if(access.code==='UNKNOWN_ROAD')g.unverifiedRoads.push(s)
  }
  for(let z=b.minZ;z<=b.maxZ;z+=32)for(let x=b.minX;x<=b.maxX;x+=32){
   await pause()
   const clip={...b,minX:x,minZ:z,maxX:Math.min(x+31,b.maxX),maxZ:Math.min(z+31,b.maxZ)}
   const items=vp.index.query(clip)
   if((stats.candidates+=items.length)>32768)throw new SearchLimit()
   try{charge(items,clip)}catch{throw new SearchLimit()}
   // Even a building with several doors is not a pedestrian shortcut.
   for(const o of items)if(o.kind==='building'&&!o.hidden){
    const geo=buildingGeometry(o)
    // Construction bounds also contain the walkable outdoor porch. Only
    // the building shell is off limits to a pedestrian route.
    const a=clipBounds({...bounds(o),minX:o.x,minZ:o.z,maxX:o.x+geo.width-1,maxZ:o.z+geo.depth-1},clip)
    for(let row=a.minZ;row<=a.maxZ;row++){
     let left=a.minX,right=a.maxX
     // Each row of the rotated rectangle is a single run of occupied cells.
     if(geo.oblique){
      while(left<=right&&!geo.contains(left-o.x,row-o.z))left++
      while(left<=right&&!geo.contains(right-o.x,row-o.z))right--
     }
     if(left>right)continue
     for(let y=Math.max(a.minY,o.y+1);y<=a.maxY;y++)
      g.interior.fill(1,g.index(left,y,row),g.index(right,y,row)+1)
    }
   }
   design(items,emit,clip)
  }
  check()
  return footprint
 }
 return {sample,overlay,check,pause,stats}
}
