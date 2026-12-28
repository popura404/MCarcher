import type {Bounds} from '../model'

export type Written={owner:string,state:string}

/** Dense buildings make a hash entry per emitted block expensive. Allocate
 * 8³ pages only where the design writes, with a bounded number of pages.
 * Widely scattered designs and huge clip boxes retain sparse addressing. */
export function overlay(clip:Bounds){
 const width=clip.maxX-clip.minX+1,depth=clip.maxZ-clip.minZ+1
 const height=clip.maxY-clip.minY+1
 const numeric=Number.isSafeInteger(width*depth*height)
 const paged=numeric&&Math.max(width,depth,height)<=0x7fffffff
 const index=(x:number,y:number,z:number)=>numeric?((y-clip.minY)*depth+z-clip.minZ)*width+x-clip.minX:x+','+y+','+z
 const pages=new Map<number,Written[]>(),sparse=new Map<number|string,Written>()
 const w=Math.ceil(width/8),d=Math.ceil(depth/8)
 let last=-1,cache:Written[]|undefined,count=0
 function page(x:number,y:number,z:number,write:boolean){
  if(!paged)return
  const key=(((y-clip.minY)>>3)*d+((z-clip.minZ)>>3))*w+((x-clip.minX)>>3)
  if(key===last&&cache)return cache
  last=key
  cache=pages.get(key)
  if(!cache&&write&&pages.size<8192){
   cache=new Array(512)
   pages.set(key,cache)
  }
  return cache
 }
 const slot=(x:number,y:number,z:number)=>(y&7)*64+(z&7)*8+(x&7)
 function put(x:number,y:number,z:number,value:Written){
  if(count+sparse.size>4_000_000)throw Error('道路复核覆盖超过四百万格，请缩小范围')
  const cells=page(x,y,z,true)
  if(!cells){sparse.set(index(x,y,z),value);return}
  const i=slot(x,y,z)
  if(!cells[i])count++
  cells[i]=value
 }
 function get(x:number,y:number,z:number){
  const cells=page(x,y,z,false)
  return cells?cells[slot(x,y,z)]:sparse.size?sparse.get(index(x,y,z)):undefined
 }
 return {get,put}
}
