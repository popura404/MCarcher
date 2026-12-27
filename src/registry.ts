import vanilla from '../data/blocks-1.20.1.json'
import vanillaBiomes from '../data/biomes-1.20.1.json'
import {indexBlocks,validateBiomes} from './catalog-data'
import {canonicalState} from '../engine/index.ts'
/** Physics belongs to one exact state, not the block's default state. */
export type BlockPhysics={support:boolean,replaceable:boolean,walkThrough:boolean,gravity:boolean,
 fluid:boolean,attached:boolean,blockEntity:boolean,paintable:boolean}
export type BlockInfo={id:string,defaultState:string,blockEntity:boolean,properties:Record<string,string[]>,name?:string,
 physics?:Record<string,BlockPhysics>}
export const baseBlocks=vanilla.blocks as unknown as BlockInfo[]
export const baseBiomes=vanillaBiomes as string[]
const biomeIndexes=new WeakMap<string[],Set<string>>()
export function biomeIndex(extra?:string[]):Set<string>{
 const list=extra??baseBiomes
 let ids=biomeIndexes.get(list)
 if(!ids||ids.size!==list.length){ids=new Set(list);biomeIndexes.set(list,ids)}
 return ids
}
/** Old catalog files have no biome registry. Never synthesize mod entries. */
export function loadBiomeCatalog(data:unknown):string[]|undefined{
 const c=data as {format?:string,dataVersion?:number,biomes?:unknown}
 if(c?.format!=='mc-map-catalog-1'||c.dataVersion!==3465)throw Error('请选择 Java 1.20.1 的 MCarcher 方块目录')
 if(c.biomes===undefined)return
 validateBiomes(c.biomes)
 return [...c.biomes]
}
// Catalog arrays belong to immutable project snapshots. Cache the lookup,
// not arbitrary agent-provided states, so repeated calls have bounded memory.
const indexed=new WeakMap<BlockInfo[],Map<string,BlockInfo>>()
export function blockIndex(extra?:BlockInfo[]){
 const list=extra?.length?extra:baseBlocks
 let dict=indexed.get(list)
 if(!dict||dict.size!==list.length){
  dict=new Map(list.map(b=>[b.id,b]))
  indexed.set(list,dict)
 }
 return dict
}
export function loadCatalog(data:unknown):Map<string,BlockInfo>{
 const c=data as any
 if(c?.format!=='mc-map-catalog-1'||!Array.isArray(c.blocks)||!c.blocks.length||c.dataVersion!==3465)throw Error('请选择 Java 1.20.1 的 MCarcher 方块目录')
 if(c.biomes!==undefined)validateBiomes(c.biomes)
 return indexBlocks(c.blocks)
}
function properties(state:string){
 const props=new Map<string,string>()
 if(!state.includes('['))return props
 for(const entry of state.split('[')[1].slice(0,-1).split(',')){
  const [k,v]=entry.split('=')
  props.set(k,v)
 }
 return props
}
/** Forge starts with defaultBlockState, then replaces only explicitly specified properties. */
export function stateResolver(extra?:BlockInfo[]){
 const blocks=blockIndex(extra),base=blockIndex()
 const cache=new Map<string,string>()
 return (state:string)=>{
  const hit=cache.get(state)
  if(hit)return hit
  const sorted=canonicalState(state),id=sorted.split('[')[0],entry=blocks.get(id)??base.get(id)
  let full=sorted
  if(entry){
   const props=properties(entry.defaultState)
   for(const [k,v] of properties(sorted)){
    if(!Object.hasOwn(entry.properties,k)||!entry.properties[k].includes(v))throw Error('目录中没有这个属性或取值 '+id+'['+k+'='+v+']')
    props.set(k,v)
   }
   if(props.size)full=id+'['+[...props].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join(',')+']'
  }
  cache.set(state,full)
  return full
 }
}
