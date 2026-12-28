import type {DistrictCandidate,PlanBatch} from '../urban/types'
import type {LandLayer} from './types'

export function stageTiles(layers:LandLayer[]):PlanBatch[]{
 return layers.flatMap(({item,stats})=>{
  let start=0
  return stats.batches.map(({chunks,writes,estimated})=>{
   const batch={ids:[item.id],tiles:{start,count:chunks},estimated,writes}
   start+=chunks
   return batch
  })
 })
}

/** The same terrain item can occupy many batches. Every chunk must be
 * accounted for once and the next item cannot cut into a layer. */
export function reviewedItems({batches,items}:DistrictCandidate){
 let index=0,offset=0
 for(const {ids,tiles} of batches){
  if(tiles){
   const o=items[index]
   if(o?.kind!=='terrain'||!o.nature||ids.length!==1||ids[0]!==o.id||
      !Number.isInteger(tiles.count)||tiles.count<1||tiles.count>32||tiles.start!==offset)return false
   offset+=tiles.count
   if(offset>o.nature.chunks.length)return false
   if(offset===o.nature.chunks.length){index++;offset=0}
  }else{
   if(offset)return false
   for(const id of ids){
    const item=items[index++]
    if(item?.id!==id||item.kind==='terrain')return false
   }
  }
 }
 return index===items.length&&offset===0
}
