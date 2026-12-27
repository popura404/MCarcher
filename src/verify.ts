import {key,readBlock,type Chunk,type HistoryPatch,type Point} from './model'
import {stateResolver,type BlockInfo} from './registry'
import {readBiome} from './terrain/store'
export type Verification={
 applied:number,waiting:number,different:number,unavailable:number,chunks:number,patches:HistoryPatch[],
 examples:(Point&{wanted:string;actual:string;biome?:boolean})[]
}
export async function verifyHistory(old:HistoryPatch[],read:(coords:number[][])=>Promise<(Chunk|null)[]>,catalog?:BlockInfo[]){
 const resolve=stateResolver(catalog)
 const same=(l:string,r:string)=>l===r||resolve(l)===resolve(r)
 const index=new Map<string,[number,number,boolean][]>()
 const patches=old.map(h=>({...h,changes:h.changes.slice(),...(h.biomes?{biomes:{...h.biomes,changes:h.biomes.changes.slice()}}:{})}))
 for(const [i,h] of old.entries())for(const cells of [h,h.biomes])if(cells)for(let n=0;n<cells.changes.length;n++){
  const row=cells.changes[n],k=key(row[0]>>4,row[2]>>4)
  if(!index.has(k))index.set(k,[])
  index.get(k)!.push([i,n,cells!==h])
 }
 const keys=[...index.keys()]
 const stats:Verification={applied:0,waiting:0,different:0,unavailable:0,chunks:keys.length,examples:[],patches}
 const unconfirmed=new Set<number>()
 for(let i=0;i<keys.length;i+=24){
  const group=keys.slice(i,i+24)
  const chunks=await read(group.map(k=>k.split(',').map(Number)))
  for(let j=0;j<group.length;j++){
   const c=chunks[j]
   for(const [idx,n,biome] of index.get(group[j])!){
    const h=old[idx],cells=biome?h.biomes!:h,row=cells.changes[n]
    const [x,y,z,t,b,seen,source]=row
    if(!c||c.partial){stats.unavailable++;unconfirmed.add(idx);continue}
    const actual=biome?readBiome(c,x,y,z):readBlock(c,x,y,z),wanted=cells.palette[t]
    if(!actual){stats.unavailable++;unconfirmed.add(idx);continue}
    const matches=(s:string)=>biome?actual===s:same(s,actual)
    if(matches(wanted)){
     stats.applied++
     ;(biome?patches[idx].biomes!:patches[idx]).changes[n]=[x,y,z,t,b,t,source??0]
     continue
    }
    unconfirmed.add(idx)
    if(h.status==='pending'&&matches(cells.palette[seen??b]))stats.waiting++
    else{
     stats.different++
     if(stats.examples.length<12)stats.examples.push({x,y,z,wanted,actual,...(biome?{biome}:{})})
    }
   }
  }
 }
 patches.forEach((h,i)=>{if(!unconfirmed.has(i))h.status='applied'})
 return stats
}
