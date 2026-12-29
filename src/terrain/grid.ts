import {AIR,buildingRegions,canonicalState} from '../../engine/index.ts'
import {groundBlock} from '../eyedropper'
import {within} from '../baseline'
import {bounds,design,hit,key,readBlock,terrainHeight,touches,type Project,type Terrain,type Bounds,type Chunk} from '../model'
import {districtEntries} from '../district-audit'
import {materialResolver,roleFor} from './properties'
import type {LayerRole} from './recipe-types'
import {describeColumn} from './sources'
import {natureTile,natureBiome,tileBlock,NO_SURFACE,overlapsCell,readBiome} from './store'
import type {GroundColumn,TerrainGrid} from './types'

export {readBiome} from './store'

type Obstacle=Bounds&{reason:string}
const unknown:GroundColumn={top:null,ground:null,water:null,depth:0,unknown:'区块缺失或未完整生成'}
const plains='minecraft:plains'

/** Shared terrain-only view. Roads, imported structures and door aprons
 * reserve their footprint. They must not be mistaken for buildable soil. */
export function createGrid(project:Project,area:Bounds,chunks?:Map<string,Chunk>,limits?:{minY:number,maxY:number},reserveEntry=true):TerrainGrid{
 const {minY,maxY}=limits??{minY:-64,maxY:319}
 const {catalog,zones,ground}=project
 const resolve=materialResolver(catalog?.blocks)
 const linked=!!(project.world||chunks)
 const layers=project.objects.filter((o):o is Terrain=>o.kind==='terrain'&&!o.hidden).reverse()
 const local=new Map<string,Terrain[]>()
 const obstacles:Obstacle[]=zones.map(b=>({...b,reason:'保护区「'+b.name+'」'}))
 const structures=project.objects.filter(o=>o.kind==='road'||o.kind==='prefab')
 for(const o of project.objects){
  if(o.kind==='building'||o.kind==='terrain'&&o.locked&&!o.nature){
   const parts=o.kind==='building'?buildingRegions(o,reserveEntry):[bounds(o)]
   for(const part of parts)obstacles.push({...part,minY,maxY:'kind' in part?part.maxY+2:part.maxY,
    reason:(o.locked?'锁定对象':'建筑地基')+'「'+o.name+'」'})
   if(o.kind==='building'&&o.entranceDesign)continue
   if(reserveEntry&&o.kind==='building')for(const {door,outside:p} of districtEntries(o)){
    const x=door.x+4*(p.x-door.x),z=door.z+4*(p.z-door.z)
    obstacles.push({minX:Math.min(x,p.x),maxX:Math.max(x,p.x),minZ:Math.min(z,p.z),maxZ:Math.max(z,p.z),
     minY,maxY:p.y+2,reason:'建筑入口「'+o.name+'」'})
   }
  }
 }
 const locked=project.objects.filter((o):o is Terrain=>o.kind==='terrain'&&!!o.locked&&!!o.nature)
 const covers=new Map<string,Map<number,string>>()
 function occupied(x:number,z:number){
  if(!structures.length)return
  const cx=x>>4,cz=z>>4,k=key(cx,cz)
  let map=covers.get(k)
  if(!map){
   map=new Map()
   const clip={minX:cx*16,minZ:cz*16,maxX:cx*16+15,maxZ:cz*16+15,minY,maxY}
   for(const o of structures)if(touches(clip,bounds(o))){
    const reason=(o.locked?'锁定对象':o.kind==='road'?'道路':o.manual?'手工笔触':'投影')+'「'+o.name+'」'
    design([o.hidden?{...o,hidden:false}:o],(x,_y,z)=>map!.set((z&15)*16+(x&15),reason),clip)
   }
   covers.set(k,map)
  }
  return map.get((z&15)*16+(x&15))
 }
 const buckets=new Map<string,GroundColumn[]>()
 let cacheX=Infinity,cacheZ=Infinity,chunk:Chunk|undefined,stack:Terrain[]=[]
 function visit(x:number,z:number){
  const cx=x>>4,cz=z>>4
  if(cacheX===cx&&cacheZ===cz)return
  cacheX=cx;cacheZ=cz
  const k=key(cx,cz)
  chunk=chunks?.get(k)
  if(chunk&&(!chunk.sections||chunk.partial||chunk.cx!==cx||chunk.cz!==cz))chunk=undefined
  stack=local.get(k)??layers.filter(o=>o.nature?!!natureTile(o,x,z):
   o.x<=cx*16+15&&o.x+o.width>cx*16&&o.z<=cz*16+15&&o.z+o.depth>cz*16)
  local.set(k,stack)
 }
 const entity=(x:number,y:number,z:number)=>{
  visit(x,z)
  return chunk?.blockEntities?.find(p=>p.x===x&&p.y===y&&p.z===z)?.id
 }
 function blocked(x:number,y:number,z:number){
  visit(x,z)
  if(linked&&!chunk)return unknown.unknown
  for(const b of obstacles)if(within(b,x,y,z))return b.reason
  if(chunk?.blockEntities?.some(p=>p.x===x&&p.z===z&&p.y===y))return '存档方块实体'
  for(const o of locked){
   const t=natureTile(o,x,z)
   if(!t)continue
   const i=(z&15)*16+(x&15)
   if(t.columns[i]!==t.columns[i+1]||natureBiome(o,x,y,z))return '锁定图层「'+o.name+'」'
  }
  return occupied(x,z)
 }
 function blockedBox(b:Bounds){
  for(const a of obstacles)if(touches(b,a))return a.reason
  if(!structures.length&&!linked&&!locked.length)return
  for(let z=b.minZ;z<=b.maxZ;z++)for(let x=b.minX;x<=b.maxX;x++){
   visit(x,z)
   if(linked&&!chunk)return unknown.unknown
   const reason=occupied(x,z)
   if(reason)return reason
   if(chunk?.blockEntities?.some(p=>within(b,p.x,p.y,p.z)))return '存档方块实体'
   for(const o of locked){
    const t=natureTile(o,x,z),i=(z&15)*16+(x&15)
    if(t&&(t.columns[i]!==t.columns[i+1]||natureBiome(o,x,b.minY,z)))return '锁定图层「'+o.name+'」'
   }
  }
 }
 function lookup(x:number,y:number,z:number,field:'state'|'rule'|'role'){
  if(y<minY||y>maxY)return
  visit(x,z)
  if(linked&&!chunk)return
  if(!zones.some(b=>within(b,x,y,z))){
   for(const o of stack){
    if(o.nature){
     const t=natureTile(o,x,z),s=t&&tileBlock(t,x,y,z,field!=='state')
     if(s!==undefined)return field==='role'?roleFor(o.nature.parameters,s):s
    }else if(hit(bounds(o),x,z)){
     const top=terrainHeight(o,x,z)
     if(y<Math.min(top,o.y)||y>Math.max(top,o.y,o.water?o.sea:o.min))continue
     if(field==='rule')return
     if(field==='role')return y>top?'water':y===top?'surface':y>=top-3?'soil':'rock'
     return y>top?(o.water&&y<=o.sea?'minecraft:water[level=0]':AIR):
      y===top?resolve(canonicalState(o.material)).state:y>=top-3?'minecraft:dirt':'minecraft:stone'
    }
   }
  }
  if(field==='state')return chunk?readBlock(chunk,x,y,z):groundBlock(ground,y)
 }
 const block=(x:number,y:number,z:number)=>lookup(x,y,z,'state')
 const rule=(x:number,y:number,z:number)=>lookup(x,y,z,'rule')
 const role=(x:number,y:number,z:number)=>lookup(x,y,z,'role') as LayerRole|undefined
 function column(x:number,z:number):GroundColumn{
  visit(x,z)
  if(linked&&!chunk)return unknown
  if(!stack.length&&!chunk)return {top:ground,ground,water:null,depth:0}
  const i=(z&15)*16+(x&15),k=key(x>>4,z>>4)
  let bucket=buckets.get(k)
  if(!bucket){bucket=[];buckets.set(k,bucket)}
  if(bucket[i])return bucket[i]
  let hint=chunk?chunk.heights[i]:ground
  for(const o of stack){
   if(!o.nature){
    if(hit(bounds(o),x,z))hint=Math.max(hint,terrainHeight(o,x,z),o.water?o.sea:minY)
    continue
   }
   const data=natureTile(o,x,z)!.columns
   if(data[i]!==data[i+1]){
    const top=data[data[i]+2]
    // Include the highest authored interval too. Imported surface summaries
    // are hints only and may predate a hidden or removed lower layer.
    hint=Math.max(hint,top===NO_SURFACE?minY:top,data[data[i+1]-3])
   }
  }
  return bucket[i]=describeColumn(y=>block(x,y,z),minY,maxY,Math.min(hint,maxY),resolve,y=>role(x,y,z))
 }
 function biome(x:number,y:number,z:number){
  if(y<minY||y>maxY)return
  visit(x,z)
  if(linked&&!chunk)return
  if(!zones.some(b=>overlapsCell(b,x&~3,y&~3,z&~3)))for(const o of stack){
   const id=natureBiome(o,x,y,z)
   if(id!==undefined)return id
  }
  return chunk?readBiome(chunk,x,y,z):plains
 }
 return {area,minY,maxY,catalog,block,biome,entity,rule,role,column,blocked,blockedBox}
}
