import {design,key,type Bounds,type Item,type Zone,type HistoryPatch} from './model'
import {within} from './baseline'

import {emitBiomes,overlapsCell} from './terrain/store'

type Load={cx:number,cz:number,writes:number}

// Count actual writes, including overwrites, without storing every coordinate.
export function worldBatches(items:Item[],zones:Zone[],area?:Bounds,signal?:AbortSignal){
 const loads=new Map<string,Load>()
 let last:Load|undefined,skipped=0
 signal?.throwIfAborted()
 function count(x:number,y:number,z:number,biome=false){
  if(zones.some(b=>(biome?overlapsCell:within)(b,x,y,z))){skipped++;return}
  if(Math.abs(x)>29999983||Math.abs(z)>29999983||y<(biome?-64:-63)||y>(biome?316:319))
   throw Error('施工坐标越界或覆盖 Y=-64 基岩层 '+[x,y,z].join())
  const cx=x>>4,cz=z>>4
  if(last?.cx!==cx||last.cz!==cz){
   const k=key(cx,cz)
   last=loads.get(k)
   if(!last){
    if(loads.size>=8192)throw Error('单次独立世界最多支持 8192 个施工区块，请缩小范围')
    loads.set(k,last={cx,cz,writes:0})
   }
  }
  last.writes++
 }
 design(items,(x,y,z)=>count(x,y,z),area)
 emitBiomes(items,(x,y,z)=>count(x,y,z,true),area)
 if(!loads.size)throw Error('没有可施工方块，请检查选区和保护范围')
 const boxes:Bounds[]=[]
 // Split only between chunks so road junctions and vertical structures stay intact.
 function divide(group:Load[]){
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity,total=0
  for(const {cx,cz,writes} of group){
   left=Math.min(left,cx);right=Math.max(right,cx)
   top=Math.min(top,cz);bottom=Math.max(bottom,cz);total+=writes
  }
  if(total>350000&&group.length>1){
   const axis=right-left>=bottom-top?'cx':'cz'
   const mid=Math.floor((axis==='cx'?left+right:top+bottom)/2)
   divide(group.filter(c=>c[axis]<=mid))
   divide(group.filter(c=>c[axis]>mid))
   return
  }
  boxes.push({
   minX:Math.max(left*16,area?.minX??-29999983),maxX:Math.min(right*16+15,area?.maxX??29999983),
   minZ:Math.max(top*16,area?.minZ??-29999983),maxZ:Math.min(bottom*16+15,area?.maxZ??29999983),
   minY:area?.minY??-64,maxY:area?.maxY??319
  })
 }
 divide([...loads.values()])
 return {boxes,skipped,chunks:loads.size}
}

export async function gzipText(text:string){
 const stream=new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))
 return new Uint8Array(await new Response(stream).arrayBuffer())
}

// Materialize editing history only if the user actually links the new save.
export async function unpackHistory(parts:Uint8Array<ArrayBuffer>[]){
 const result:HistoryPatch[]=[]
 for(const part of parts){
  const stream=new Blob([part]).stream().pipeThrough(new DecompressionStream('gzip'))
  const batch:HistoryPatch=await new Response(stream).json()
  result.push({...batch,status:'applied'})
 }
 return result
}
