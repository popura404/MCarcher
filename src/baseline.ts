import {hit,type Bounds,type HistoryPatch,type Zone} from './model'
import {containsCell,overlapsCell} from './terrain/store'
export type Prior={wanted:string,original:string,observed?:string,owner:string}
export type CellMap=Map<string,number[]>
export type Scope={single?:boolean,hidden?:string[],area?:Bounds,zones:Zone[],claimed?:Set<string>,biome?:boolean}
export const within=(b:Bounds,x:number,y:number,z:number)=>hit(b,x,z)&&y>=b.minY&&y<=b.maxY
/** Each position gets one owner and three states. The original predates the
 * first patch, the observed state is from the most recent disk read, and the
 * wanted state is the design that that export asked Forge to construct. */
export function mergeBaseline(old:HistoryPatch[],coords:CellMap,owners:Map<string,number>,scope:Scope,encode:(state:string)=>number){
 const prior=new Map<string,Prior>(),keep:HistoryPatch[]=[]
 const hidden=new Set(scope.hidden)
 for(const batch of old){
  const remaining:number[][]=[]
  for(const row of batch.changes){
   const [x,y,z,goal,base,seen,source]=row
   if(base<0)continue
   const owner=batch.ids[source??0]
   if(scope.area&&!(scope.biome?containsCell:within)(scope.area,x,y,z)||scope.zones.some(zone=>(scope.biome?overlapsCell:within)(zone,x,y,z))){
    remaining.push(row);continue
   }
   const k=x+','+y+','+z
   const designed=coords.has(k)
   if(scope.claimed?.has(k)||!designed&&(hidden.has(owner)||scope.single&&!owners.has(owner))){
    remaining.push(row);continue
   }
   const original=batch.palette[base],wanted=batch.palette[goal]
   const observed=batch.status==='pending'?batch.palette[seen??base]:undefined
   prior.set(k,{original,wanted,observed,owner})
   if(!designed){
    if(!owners.has(owner))owners.set(owner,owners.size)
    coords.set(k,[x,y,z,encode(original),owners.get(owner)!])
   }
  }
  if(remaining.length)keep.push({ids:batch.ids,status:batch.status,palette:batch.palette,changes:remaining})
 }
 return {prior,keep}
}

import type {Chunk} from './model'
import {isAir} from '../engine/states.ts'
import {colorForBlock} from '../world/colors.cjs'
type IndexedPatch=HistoryPatch&{biomeOnly?:boolean}
export type HistoryIndex=Map<string,Map<IndexedPatch,number[][]>>
export function indexHistory(batches:HistoryPatch[]):HistoryIndex{
 const index:HistoryIndex=new Map()
 for(const h of batches)for(const batch of h.biomes?[h,{...h,...h.biomes,biomeOnly:true}]:[h])for(const row of batch.changes){
  const k=(row[0]>>4)+','+(row[2]>>4)
  let bucket=index.get(k)
  if(!bucket){bucket=new Map();index.set(k,bucket)}
  let rows=bucket.get(batch)
  if(!rows){rows=[];bucket.set(batch,rows)}
  rows.push(row)
 }
 return index
}
/** Only mutate the isolated copy returned by IPC. The game, disk cache,
 * preflight and conflict verifier continue to read the real saved world. */
export function restorePreview(c:Chunk,rows:Map<IndexedPatch,number[][]>|undefined,hidden:Set<string>,zones:Zone[],minY:number){
 if(!c.sections||!rows||c.partial)return
 const ids=new Map(c.palette.map((s,i)=>[s,i]))
 const sections=new Map(c.sections.map(s=>[s.y,s]))
 const touched=new Set<number>()
 for(const [batch,group] of rows)for(const [x,y,z,target,original,observed,source] of group){
  if(original===-1||hidden.has(batch.ids[source??0])||zones.some(zone=>(batch.biomeOnly?overlapsCell:within)(zone,x,y,z)))continue
  if(batch.biomeOnly){
   const sec=c.biomes?.find(s=>s.y===(y>>4))
   if(!sec)continue
   const i=(y>>2&3)*16+(z>>2&3)*4+(x>>2&3)
   const now=sec.palette[sec.cells[i]],base=batch.palette[original]
   if(now===base||now!==batch.palette[target]&&(batch.status==='applied'||now!==batch.palette[observed]))continue
   let ix=sec.palette.indexOf(base)
   if(ix<0){
    if(sec.palette.length>=256)throw Error('区段预览群系调色板超出上限')
    ix=sec.palette.push(base)-1
   }
   sec.cells[i]=ix
   continue
  }
  const dy=y>>4,column=(z&15)*16+(x&15),i=(y&15)*256+column
  let sec=sections.get(dy)
  const now=c.palette[sec?.blocks[i]??0],base=batch.palette[original]
  if(now===base||now!==batch.palette[target]&&(batch.status==='applied'||now!==batch.palette[observed]))continue
  let id=ids.get(base)
  if(id===undefined){
   if(c.palette.length>=65536)throw Error('区块预览调色板超出上限')
   ids.set(base,id=c.palette.length);c.palette.push(base)
  }
  if(!sec){
   sec={y:dy,blocks:new Uint16Array(4096)}
   c.sections.push(sec);sections.set(dy,sec)
  }
  sec.blocks[i]=id
  touched.add(column)
 }
 if(!touched.size)return
 const descending=[...c.sections].sort((a,b)=>b.y-a.y)
 columns:for(const column of touched){
  for(const sec of descending)for(let y=15;y>=0;y--){
   const i=sec.blocks[y*256+column],s=c.palette[i]
   if(isAir(s))continue
   c.top[column]=i;c.heights[column]=sec.y*16+y;c.colors[column]=colorForBlock(s)
   continue columns
  }
  c.heights[column]=minY-1;c.colors[column]=0;c.top[column]=0
 }
}
