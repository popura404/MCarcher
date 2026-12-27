import {createHash} from 'node:crypto'
import type {Bounds} from '../src/model'
import type {Clash} from '../src/conflicts'

type Cells={palette:string[],changes:number[][]}
type Packet=Cells&{biomeChanges?:number[][],biomePalette?:string[]}

// Compare actual states rather than palette indices. The compiler omits cells
// already at the target; a change can therefore add or remove a row.
function differences(before:string,after:string){
 const a:Packet=JSON.parse(before),b:Packet=JSON.parse(after)
 const biomes=(o:Packet)=>({changes:o.biomeChanges??[],palette:o.biomePalette??[]})
 const blocks=compare(a,b),cells=compare(biomes(a),biomes(b),true)
 return {conflicts:blocks.conflicts+cells.conflicts,examples:[...blocks.examples,...cells.examples].slice(0,8)}
}
function compare(old:Cells,current:Cells,biome=false){
 const previous=new Map<string,number[]>()
 for(const row of old.changes)previous.set(row.slice(0,3).join(),row)
 let conflicts=0
 const examples:Clash[]=[]
 function changed(x:number,y:number,z:number,previous:string,actual:string,next:string){
  conflicts++
  if(examples.length<8)examples.push({...(biome?{x:x*4,y:y*4,z:z*4,biome}:{x,y,z}),kind:'changed',previous,actual,next})
 }
 for(const [x,y,z,to,from] of current.changes){
  const key=[x,y,z].join(),row=previous.get(key)
  const next=current.palette[to],actual=current.palette[from]
  const prior=row?old.palette[row[4]]:next
  if(prior!==actual)changed(x,y,z,prior,actual,next)
  previous.delete(key)
 }
 for(const [x,y,z,to,from] of previous.values()){
  changed(x,y,z,old.palette[from],old.palette[to],old.palette[to])
 }
 return {conflicts,examples}
}

// One instance per session revision. The compiled Forge packet includes the
// exact coordinates, wanted states and expected originals, not path or label.
// Retain digests when dropping large snapshots so eviction never grants a write.
export class PatchPreviews {
 private digests=new Map<string,string>()
 private snapshots=new Map<string,string>()
 private bytes=0

 checkBundle(id:string|undefined,area:Bounds|undefined,parts:{name:string,text:string}[],dryRun:boolean){
  const scope=JSON.stringify(['bundle',id,area&&[area.minX,area.minY,area.minZ,area.maxX,area.maxY,area.maxZ]])
  const hash=createHash('sha256')
  for(const {name,text} of parts)hash.update(name).update('\0').update(text).update('\0')
  const digest=hash.digest('hex')
  if(dryRun){this.digests.set(scope,digest);return}
  const expected=this.digests.get(scope)
  if(!expected)return {valid:false,previewRequired:true}
  if(expected!==digest)return {valid:false,previewStale:true}
 }

 check(id:string|undefined,area:Bounds|undefined,text:string,dryRun:boolean){
  const scope=JSON.stringify([id,area&&[area.minX,area.minY,area.minZ,area.maxX,area.maxY,area.maxZ]])
  const expected=this.digests.get(scope)
  if(!dryRun&&!expected)return // Direct export without an earlier preview.
  const digest=createHash('sha256').update(text).digest('hex')
  if(!dryRun){
   if(expected===digest)return
   const previous=this.snapshots.get(scope)
   return {valid:false,previewStale:true,...(previous?differences(previous,text):{})}
  }
  this.digests.set(scope,digest)
  this.bytes-=this.snapshots.get(scope)?.length??0
  this.snapshots.delete(scope)
  this.snapshots.set(scope,text)
  this.bytes+=text.length
  while(this.bytes>64*1024*1024||this.snapshots.size>8){
   const oldest=this.snapshots.keys().next().value!
   this.bytes-=this.snapshots.get(oldest)!.length
   this.snapshots.delete(oldest)
  }
 }
}
