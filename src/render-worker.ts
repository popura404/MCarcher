import {bounds,design,hit,touches,type Chunk,type Item,type Zone} from './model'
import {emitBiomes,overlapsCell,readBiome} from './terrain/store'
import {biomeColor} from './terrain/tint'
import {geometry,native,rects,volume} from './mesh'
import {colorForBlock} from '../world/colors.cjs'
import {applyDelta,SceneIndex} from './spatial'
import {hidesSide} from './model-edges'
import {drawing,FIRST_PANE,FIRST_PART,partId} from './architecture-models'
import type {Emit} from '../engine/model.ts'
const scene=new SceneIndex()
let original=false,items:Item[]=[],zones:Zone[]=[],ground=64,cut:number|null=null
const colors=new Map<string,number>()
let decorate=false
let vanilla=new Set<string>()
const MODEL=0x01000000
// Skip buried solid terrain before creating instances. More complex models
// are classified conservatively after decoding their textures and geometry.
const terrain=/^minecraft:(?:stone|dirt|grass_block|bedrock|coarse_dirt|rooted_dirt|podzol|mycelium|deepslate|andesite|diorite|granite|gravel|sand|red_sand|sandstone|cobblestone|netherrack|end_stone|tuff|calcite|clay|snow_block|bricks|stone_bricks|iron_block|[a-z_]+_(?:concrete|planks|ore|wool))$/
const glass=/^minecraft:(?:glass|tinted_glass|[a-z_]+_stained_glass)$/
type ModelCells={state:string,biome?:string,tint:number,solid:boolean,join?:string,fluid?:string,points:number[],masks:number[]}
function fluidJoin(fluid:string,state:string){
 const level=Number(/\blevel=(\d+)/.exec(state)?.[1]??0)
 return fluid+':'+(state.includes('covered=true')?9:level>=8?8:8-level)
}
// Keep the unlinked workspace ground distinct from imported world colors.
const flatSurface=0x809978
const special:Record<string,number>={black_concrete:0x414950,blue_concrete:0x416eb6,cyan_concrete:0x38858f,light_blue_stained_glass:0x6099af,glass:0x95c5d6,orange_terracotta:0xc66a42,smooth_stone:0xb6b7b2,grass_block:0x84ab65,flowering_azalea:0x829e4a,azalea_leaves:0x658f44,moss_block:0x648244,polished_diorite:0xb7b9b3,waxed_oxidized_cut_copper:0x459485,oak_leaves:0x548344,polished_basalt:0x485661,smooth_sandstone:0xe6d1aa,stone_bricks:0x939999,bricks:0xb56950}
function color(s:string){
 let c=colors.get(s)
 if(c===undefined){
  c=special[s.split('[')[0].replace(/^minecraft:/,'')]??colorForBlock(s)
  if(colors.size>32000)colors.clear()
  colors.set(s,c)
 }
 return c
}
type Request={cx:number,cz:number,chunk:Chunk|null,mesh:boolean,version:number,empty:boolean}
const linear=Uint8Array.from({length:256},(_,i)=>Math.round((i<=10?i/3294.6:((i/255+.055)/1.055)**2.4)*255))
function bake(c:number){
 if(c===0)return 0
 return 0x1000000|(linear[c>>16&255]<<16)|(linear[c>>8&255]<<8)|linear[c&255]
}
function render({cx,cz,chunk:c,mesh,version,empty}:Request){
 const x0=cx*16,z0=cz*16
 const clip={minX:x0-1,maxX:x0+16,minZ:z0-1,maxZ:z0+16,minY:-4096,maxY:cut??4095}
 const objects=original?[]:scene.query(clip).filter(o=>!o.hidden&&touches(bounds(o),clip))
 const locks=zones.filter(z=>touches(z,clip))
 const quarts=new Map<number,string>()
 const quartKey=(x:number,y:number,z:number)=>(y>>2)*16+(z>>2&3)*4+(x>>2&3)
 emitBiomes(objects,(x,y,z,id)=>{
  if(!locks.some(b=>overlapsCell(b,x,y,z)))quarts.set(quartKey(x,y,z),id)
 },{...clip,minY:-4096,maxY:4095})
 const tinted=!!(quarts.size||c?.biomes?.length)
 function sample(x:number,y:number,z:number){
  const id=quarts.get(quartKey(x,y,z))??(c&&readBiome(c,x,y,z))
  return id&&id!=='minecraft:plains'?id:undefined
 }
 const heights=c?c.heights.slice():new Int16Array(256).fill(empty?-4096:ground)
 const rgb=c?c.colors.slice():new Uint32Array(256).fill(empty?0:flatSurface)
 const top=heights.slice()
 const sectionMap=new Map<number,Uint32Array>()
 const get=(y:number)=>{
  let s=sectionMap.get(y)
  if(!s){s=new Uint32Array(324*16);sectionMap.set(y,s)}
  return s
 }
 const layers=new Map<number,number[]>()
 const paletteIDs=new Map<string,number>()
 const imports:ModelCells[]=[]
 const decorated=decorate&&mesh
 function paint(state:string,biome?:string){
  // Waterlogged is a block-state property on leaves, including dry leaves.
  // Match the actual ID before looking up the biome tint.
  const block=biome?state.split('[',1)[0]:''
  const c=biome?biomeColor(biome,block==='minecraft:water'||block==='minecraft:bubble_column'?'water':
    block.endsWith('_leaves')||block==='minecraft:vine'?'foliage':'grass'):color(state)
  if(!decorated)return c
  if(!c)return 0
  const key=biome?state+'\n'+biome:state
  let index=paletteIDs.get(key)
  if(index===undefined){
   const id=block||state.split('[',1)[0]
   if(id.startsWith('minecraft:')&&!vanilla.has(id))return c
   const fluid=id==='minecraft:lava'?'lava':id==='minecraft:water'||id==='minecraft:bubble_column'?'water':undefined
   const join=fluid?fluidJoin(fluid,state):glass.test(id)?id:undefined
   index=imports.length
   imports.push({state,biome,tint:c,solid:terrain.test(id),join,fluid,points:[],masks:[]})
   paletteIDs.set(key,index)
  }
  return MODEL|index
 }
 const dependent=/^minecraft:(?:grass_block|grass|tall_grass|fern|large_fern|sugar_cane|water|bubble_column|(?:oak|dark_oak|jungle|acacia|mangrove)_leaves|vine)(?:\[|$)/
 const out={cx,cz,version,empty,heights,rgb,top,partial:c?.partial||false,detail:mesh,native}
 if(!mesh&&!objects.length&&cut===null)return out
 const full=mesh||!!c?.sections||!c
 if(c?.sections){
  const palette=Uint32Array.from(c.palette,s=>paint(s))
  const biomeTint=tinted?c.palette.map(s=>dependent.test(s)):undefined
  let highest=-4096,lowest=4095
  for(const y of heights)if(y> -4096){highest=Math.max(highest,y);lowest=Math.min(lowest,y)}
  for(const o of objects)lowest=Math.min(lowest,bounds(o).minY)
  for(const sec of c.sections){
   const y0=sec.y*16
   if(y0>clip.maxY||y0>highest||y0+15<Math.min(lowest,clip.maxY)-24)continue
   const s=get(sec.y)
   for(let y=0;y<16&&y+y0<=clip.maxY;y++)for(let z=0;z<16;z++){
    const idx=y*324+(z+1)*18+1,offset=y*256+z*16
    for(let x=0;x<16;x++){
     const n=sec.blocks[offset+x]
     s[idx+x]=biomeTint?.[n]?paint(c.palette[n],sample(x+x0,y+y0,z+z0)):palette[n]
    }
   }
  }
 }else if(!c&&!empty){
  for(let y=ground-3;y<=Math.min(ground,clip.maxY);y++){
   const s=get(Math.floor(y/16)),start=(y&15)*324
   s.fill(y===ground?flatSurface:0x8e755f,start,start+324)
   if(y===ground&&quarts.size)for(let z=0;z<16;z++)for(let x=0;x<16;x++){
    const id=sample(x+x0,y,z+z0)
    if(id)s[start+(z+1)*18+1+x]=biomeColor(id,'grass')
   }
  }
 }
 // Parametric component tags are the fallback for buildings without client
 // resources. Never combine one of those tags with a palette index.
 let building=false
 const write:Emit=(x,y,z,state)=>{
  if(locks.some(l=>hit(l,x,z)&&y>=l.minY&&y<=l.maxY))return
  const s=get(Math.floor(y/16))
  const tint=paint(state,tinted&&x>=x0&&x<x0+16&&z>=z0&&z<z0+16&&dependent.test(state)?sample(x,y,z):undefined)
  s[(y&15)*324+(z-z0+1)*18+(x-x0+1)]=building&&tint&&tint<MODEL&&state.startsWith('minecraft:')?tint|(partId(state)<<24):tint
 }
 const buildings=mesh?objects.filter(o=>o.kind==='building'):undefined
 if(buildings?.length){
  const names=new Set(buildings.map(o=>o.id))
  write.source=id=>{building=names.has(id)}
 }
 design(objects,write,clip)
 if(full){top.fill(-4096);rgb.fill(0)}
 const batches:{y:number,data:Uint32Array}[]=[]
 // A model cell holds an index into this chunk's palette in its low 24 bits.
 // The renderer can swap in new assets without reading or meshing the chunk again.
 let partBudget=20000,glassBudget=3072
 const record=(id:number,x:number,y:number,z:number)=>{
  let points=layers.get(id)
  if(!points)layers.set(id,points=[])
  points.push(x,y,z)
 }
 const sections=decorated||buildings?.length?[...sectionMap].sort((a,b)=>b[0]-a[0]):sectionMap
 const modelAt=(n:number|undefined)=>n&&(n>>>24)===1?imports[n&0xffffff]:undefined
 for(const [sy,s] of sections){
  let has=false
  for(let y=15;y>=0;y--){
   const py=sy*16+y
   for(let z=0;z<16;z++){
    const idx=y*324+(z+1)*18+1
    for(let x=0;x<16;x++){
     const p=z*16+x
     const value=s[idx+x]
     if(!value)continue
     const id=value>>>24
     if(id===1){
      let layer=imports[value&0xffffff]
      if(py>=top[p]){top[p]=py;rgb[p]=layer.tint}
      const k=idx+x
      const candidates=[s[k-1],s[k+1],y?s[k-324]:sectionMap.get(sy-1)?.[k+4860],
       y<15?s[k+324]:sectionMap.get(sy+1)?.[k-4860],s[k-18],s[k+18]]
      if(layer.fluid&&modelAt(candidates[3])?.fluid===layer.fluid){
       const fluid='minecraft:'+layer.fluid
       if(vanilla.has(fluid))layer=imports[paint(fluid+'[covered=true,level=0]',layer.biome)&0xffffff]
      }
      let mask=0
      for(let face=0;face<6;face++){
       const n=candidates[face]
       if(n&&!(n>>>24))continue
       const other=modelAt(n)
       if(other?.solid)continue
       if(layer.fluid&&other?.fluid===layer.fluid){
        if(face===2||face===3)continue
        const adj=k+(face===0?-1:face===1?1:face===4?-18:18)
        const above=modelAt(y<15?s[adj+324]:sectionMap.get(sy+1)?.[adj-4860])
        if(above?.fluid===layer.fluid)continue
       }
       if(layer.join&&hidesSide(layer.join,other?.join))continue
       mask|=1<<face
      }
      if(!mask&&layer.solid)continue
      layer.points.push(x,py,z)
      layer.masks.push(mask)
      continue
     }
     if(py>=top[p]){top[p]=py;rgb[p]=value&0xffffff}
     if(id){
      if(id>=FIRST_PANE){
       // Retain tagged samples until all neighbours have been read. Suppress
       // the internal faces of contiguous glass, even across chunk seams.
       if(glassBudget>=6&&layers.size<=50){
        const k=idx+x
        const adjacent=[s[k-1],s[k+1],y?s[k-324]:sectionMap.get(sy-1)?.[k+4860]??0,
          y<15?s[k+324]:sectionMap.get(sy+1)?.[k-4860]??0,s[k-18],s[k+18]]
        for(let face=0;face<6;face++){
         const n=adjacent[face]
         if(!n||((n>>>24)>0&&(n>>>24)<FIRST_PANE)){record(id+face,x,py,z);glassBudget--}
        }
        continue
       }
      }else if(id>=FIRST_PART){
       const ticks=drawing(id)!.triangles
       if(partBudget>=ticks&&(layers.has(id)||layers.size<48)){
        partBudget-=ticks;record(id,x,py,z);continue
       }
      }
      s[idx+x]=value&0xffffff
     }
     has=true
    }
   }
  }
  if(!mesh||!has)continue
  const below=sectionMap.get(sy-1),above=sectionMap.get(sy+1)
  volume.fill(0)
  for(let i=0;i<s.length;i++)if(s[i]&&!(s[i]>>>24))volume[i+324]=bake(s[i])
  if(below)for(let i=0;i<324;i++)volume[i]=below[4860+i]>>>24?0:below[4860+i]
  if(above)for(let i=0;i<324;i++)volume[i+5508]=above[i]>>>24?0:above[i]
  const data=rects()
  if(data.length)batches.push({y:sy*16,data:data.slice()})
 }
 return mesh?{...out,...geometry(batches),
  mods:imports.filter(m=>m.points.length).map(({state,biome,tint,points,masks,join})=>({state,...(biome?{biome}:{}),tint,join,points:Int16Array.from(points),masks:Uint8Array.from(masks)})),
  layers:[...layers].map(([id,a])=>({id,points:Int16Array.from(a)}))}:out
}
self.onmessage=({data})=>{
 if(data.type==='decorations'){
  decorate=data.enabled
  vanilla=new Set(data.vanilla??[])
  return
 }
 if(data.type==='scene'){
  original=data.original;items=applyDelta(items,data.patch);scene.replace(items);ground=data.ground;cut=data.cut;zones=data.zones;return
 }
 try{
  const result=render(data)
  const transfers=Object.values(result).filter(ArrayBuffer.isView).map(a=>(a as ArrayBufferView).buffer)
  if('layers' in result&&result.layers)for(const entry of result.layers)transfers.push(entry.points.buffer)
  if('mods' in result&&result.mods)for(const entry of result.mods)transfers.push(entry.points.buffer,entry.masks.buffer)
  ;(self as unknown as Worker).postMessage(result,transfers as Transferable[])
 }catch(e){postMessage({cx:data.cx,cz:data.cz,version:data.version,error:(e as Error).message})}
}
