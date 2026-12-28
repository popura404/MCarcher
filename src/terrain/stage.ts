import {isAir} from '../../engine/states.ts'
import {uid,valid,type Point,type Terrain} from '../model'
import {biomeIndex} from '../registry'
import {checkArea} from './archive'
import {materialResolver,roleFor} from './properties'
import {describeColumn} from './sources'
import {containsCell,NO_SURFACE} from './store'
import type {TerrainGrid,TerrainSink,NatureLayer,NatureStats,NatureChunk,TerrainProblem} from './types'

type Bucket={
 cx:number,cz:number,columns:Map<number,number[]>,biomes:Map<number,string>,
 palette:Map<string,number>,rules:Map<string,number>,attempts:number
}
export interface LayerOptions {
 id?:string
 name:string
 revision?:number
 seed?:number
 operation:string
 parameters:Record<string,unknown>
 check?:()=>void
 onProgress?:(stage:string,done:number,total:number)=>void
 /** Sources retain the complete volume, including unchanged air. */
 snapshot?:boolean
 previous?:NatureLayer
}
function code(p:Map<string,number>,s:string){
 const i=p.get(s)
 if(i!==undefined)return i
 if(p.size===65536)throw Error('单区块材料或规则达到 65536 项上限')
 p.set(s,p.size)
 return p.size-1
}

/** The immutable result has a single state per authored voxel. Vertical
 * spans keep a 384-high solid column constant size in either scan direction. */
function overlay(a:number[],lo:number,hi:number,n:number,rule:number){
 const length=a.length
 if(!length||a[length-3]<lo){
  if(length&&a[length-3]===lo-1&&a[length-2]===n&&a[length-1]===rule)a[length-3]=hi
  else a.push(lo,hi,n,rule)
  return
 }
 if(hi===a[0]-1&&a[2]===n&&a[3]===rule){a[0]=lo;return}
 let i=0
 while(i<length&&a[i+1]<lo)i+=4
 let j=i
 while(j<length&&a[j]<=hi)j+=4
 const insert=[lo,hi,n,rule]
 if(i<j&&a[i]<lo)insert.unshift(a[i],lo-1,a[i+2],a[i+3])
 if(i<j&&a[j-3]>hi)insert.push(hi+1,a[j-3],a[j-2],a[j-1])
 a.splice(i,j-i,...insert)
}

export function stageLayer(grid:TerrainGrid,options:LayerOptions){
 const {area}=grid
 checkArea(area)
 if(area.minY<grid.minY||area.maxY>grid.maxY)throw Error('生成范围超出目标维度高度')
 const stats:NatureStats={columns:0,changed:0,biomes:0,cut:0,filled:0,replaced:0,chunks:0,skipped:0,
  batches:[],problems:[],rules:Object.create(null),materials:Object.create(null)}
 const resolve=materialResolver(grid.catalog?.blocks),biomeIds=biomeIndex(grid.catalog?.biomes)
 const failures=new Map<string,TerrainProblem>(),buckets=new Map<number,Bucket>()
 let failed=false,last:Bucket|undefined,attempts=0
 function bucket(x:number,z:number){
  const cx=x>>4,cz=z>>4
  if(last?.cx===cx&&last.cz===cz)return last
  const key=cz*4194304+cx
  last=buckets.get(key)
  if(!last){
   last={cx,cz,columns:new Map(),biomes:new Map(),palette:new Map(),rules:new Map(),attempts:0}
   buckets.set(key,last)
  }
  return last
 }
 function issue(reason:string,point:Point,fatal=true,count=1){
  failed||=fatal
  const k=Number(fatal)+reason,old=failures.get(k)
  if(old){old.count+=count;return}
  if(failures.size===128){
   if(!fatal||stats.problems.some(p=>p.fatal))return
   // Keep the first blocking issue in the same index as the visible list
   // so subsequent intervals still contribute to its affected cell count.
   const removed=stats.problems.pop()!
   failures.delete(Number(removed.fatal)+removed.reason)
  }
  const p={reason,point:{x:point.x,y:point.y,z:point.z},fatal,count}
  failures.set(k,p)
  stats.problems.push(p)
 }
 function skip(reason:string,p:Point){stats.skipped++;issue(reason,p,false)}
 function check(){options.check?.()}
 function fill(x:number,z:number,lo:number,hi:number,raw:string,rule=''){
  if(!Number.isInteger(x)||!Number.isInteger(z)||!Number.isInteger(lo)||!Number.isInteger(hi)||lo>hi||
     x<area.minX||x>area.maxX||z<area.minZ||z>area.maxZ||lo<area.minY||hi>area.maxY){
   issue('方块越过可编辑范围',{x,y:lo,z});return
  }
  // A uniform layer is emitted as one inclusive vertical interval. Report
  // the same number of cells as a weighted mix evaluated one voxel at a time.
  const mat=resolve(raw),count=hi-lo+1
  if(mat.blockEntity||!mat.paintable&&!(options.operation==='snapshot'&&!mat.registered)){
   issue((mat.blockEntity?'方块实体不允许写入 ':'材料未注册或不适合绘制 ')+mat.state,{x,y:lo,z},true,count)
   return
  }
  if(!mat.registered)issue('已保留未知状态，导出前请导入目标目录 '+mat.state,{x,y:lo,z},false,count)
  const b=bucket(x,z)
  if(((attempts+=count)&4095)<count)check()
  if((b.attempts+=count)>1250000)throw Error('单区块试写超过 125 万次，请减少叠加或拆分操作')
  const i=(z&15)*16+(x&15)
  let a=b.columns.get(i)
  if(!a){a=[];b.columns.set(i,a)}
  overlay(a,lo,hi,code(b.palette,mat.state),code(b.rules,rule))
 }
 function setBiome(x:number,y:number,z:number,id:string){
  if(!Number.isInteger(x)||!Number.isInteger(y)||!Number.isInteger(z))throw Error('群系坐标须为整数')
  x&=~3;y&=~3;z&=~3
  const p={x,y,z}
  if(!containsCell(area,x,y,z)){skip('跳过跨界群系单元',p);return}
  if(!biomeIds.has(id))return issue('目标目录未注册群系 '+id,p)
  const box={minX:x,minY:y,minZ:z,maxX:x+3,maxY:y+3,maxZ:z+3}
  if(grid.blockedBox){
   const why=grid.blockedBox(box)
   if(why){skip(why,p);return}
  }else for(let a=x;a<=x+3;a++)for(let b=z;b<=z+3;b++)for(let h=y;h<=y+3;h++){
   const why=grid.blocked(a,h,b)
   if(why){skip(why,p);return}
  }
  const before=grid.biome(x,y,z)
  if(before===undefined)return issue('原群系未知，请先补读区段',p)
  const b=bucket(x,z)
  if(++b.attempts>1250000)throw Error('单区块群系试写超限')
  const key=((z>>2&3)*4+(x>>2&3))*2048+(y>>2)+1024
  if(before===id&&!options.snapshot)b.biomes.delete(key)
  else b.biomes.set(key,id)
  if(!(++attempts&4095))check()
 }
 const sink:TerrainSink={set:(x,y,z,state,rule)=>fill(x,z,y,y,state,rule),fill,setBiome,skip,issue,check}

 // Replacement removes the complete prior layer. Carry protected columns
 // forward even if this generation no longer attempts to write them.
 const retained=new Map<Bucket,Map<number,number[]>>()
 function protect(layer:NatureLayer){
  for(const t of layer.chunks){
   check()
   const {columns:a,cx,cz,biomes}=t
   for(let i=0;i<256;i++){
    if(a[i]===a[i+1])continue
    const x=cx*16+(i&15),z=cz*16+(i>>4)
    const lo=a[a[i]+3],hi=a[a[i+1]-3]
    const reason=grid.blockedBox?.({minX:x,minZ:z,maxX:x,maxZ:z,minY:lo,maxY:hi})
    if(!reason)continue
    if(x<area.minX||x>area.maxX||z<area.minZ||z>area.maxZ||lo<area.minY||hi>area.maxY){
     issue('范围变化将移除受保护的旧列 · '+reason,{x,y:lo,z});continue
    }
    if(/未完整生成|缺失/.test(reason)){issue(reason,{x,y:lo,z});continue}
    const b=bucket(x,z)
    const copy=[a[a[i]],a[a[i]+1],a[a[i]+2]]
    for(let j=a[i]+3;j<a[i+1];j+=4)
     copy.push(a[j],a[j+1],code(b.palette,t.palette[a[j+2]]),code(b.rules,t.rules[a[j+3]]))
    if(!retained.has(b))retained.set(b,new Map())
    retained.get(b)!.set(i,copy)
    skip('保留受保护的旧列 · '+reason,{x,y:lo,z})
   }
   for(let i=0;i<biomes.length;i+=3){
    const q=biomes[i],x=cx*16+(q&3)*4,z=cz*16+(q>>2)*4,y=biomes[i+1]*4
    const why=grid.blockedBox?.({minX:x,minZ:z,minY:y,maxX:x+3,maxY:y+3,maxZ:z+3})
    if(!why)continue
    if(!containsCell(area,x,y,z)){issue('无法移除受保护的旧群系 · '+why,{x,y,z});continue}
    bucket(x,z).biomes.set(q*2048+(y>>2)+1024,t.biomePalette[biomes[i+2]])
    skip('保留受保护的旧群系 · '+why,{x,y,z})
   }
  }
 }
 function finish(){
  if(options.previous)protect(options.previous)
  check()
  const layer:NatureLayer={version:1,operation:options.operation,area,seed:options.seed??1997,revision:options.revision??1,
   parameters:options.parameters,chunks:[]}
  const entries=[...buckets.values()].sort((a,b)=>a.cz-b.cz||a.cx-b.cx)
  let processed=0
  for(const b of entries){
   if(!(processed++%8)){check();options.onProgress?.('逐列核对地层与保护范围',processed-1,entries.length)}
   const palette=[...b.palette.keys()],rules=[...b.rules.keys()],a=new Array<number>(257)
   const {cx,cz}=b
   const tile:NatureChunk={cx,cz,palette,rules,columns:new Int32Array(),biomes:new Int32Array(),biomePalette:[]}
   let estimated=0
   for(let i=0;i<256;i++){
    a[i]=a.length
    const prior=retained.get(b)?.get(i)
    if(prior){
     for(let k=3;k<prior.length;k+=4)estimated+=prior[k+1]-prior[k]+1
     a.push(...prior);continue
    }
    const runs=b.columns.get(i)
    if(!runs)continue
    const x=cx*16+(i&15),z=cz*16+(i>>4)
    const old=grid.column(x,z)
    if(old.unknown){issue(old.unknown,{x,y:area.minY,z});continue}
    const start=a.length
    a.push(NO_SURFACE,NO_SURFACE,NO_SURFACE)
    let highest=grid.minY
    for(let k=0;k<runs.length;k+=4){
     const n=runs[k+2],r=runs[k+3],state=palette[n],rule=rules[r]
     const prop=resolve(state)
     for(let y=runs[k];y<=runs[k+1];y++){
      const before=grid.block(x,y,z)
      if(before===undefined){issue('未能核实原方块',{x,y,z});continue}
      if(!options.snapshot&&before===state)continue
      const why=grid.blocked(x,y,z)
      if(why){
       if(/道路|建筑入口|地基|方块实体/.test(why))issue(why,{x,y,z})
       else skip(why,{x,y,z})
       continue
      }
      if(resolve(before).blockEntity){issue('不能覆盖含方块实体的材料 '+before,{x,y,z});continue}
      if(prop.gravity){
       const base=a.length>start+3&&a[a.length-3]===y-1?palette[a[a.length-2]]:grid.block(x,y-1,z)
       if(!base||!resolve(base).support)issue('重力方块下方缺少支撑 '+state,{x,y,z})
      }
      if(state!==before){
       if(isAir(state))stats.cut++
       else if(isAir(before))stats.filled++
       else stats.replaced++
       stats.changed++
      }
      estimated++
      if(rule)stats.rules[rule]=(stats.rules[rule]??0)+1
      stats.materials[state]=(stats.materials[state]??0)+1
      if(a.length>start+3&&a[a.length-3]===y-1&&a[a.length-2]===n&&a[a.length-1]===r)a[a.length-3]++
      else a.push(y,y,n,r)
      if(!isAir(state))highest=y
     }
    }
    if(a.length===start+3){a.length=start;continue}
    stats.columns++
    // The column scanner visits cells from the top down. Keep state and
    // role on precisely the same span, even through sparse excavations.
    let cursor=a.length-4
    const after=describeColumn(y=>{
     while(cursor>=start+3&&y<a[cursor])cursor-=4
     if(cursor>=start+3&&y<=a[cursor+1])return palette[a[cursor+2]]
     return grid.block(x,y,z)
    },grid.minY,grid.maxY,Math.max(highest,old.top??grid.minY),resolve,
    y=>cursor>=start+3&&y<=a[cursor+1]?roleFor(layer.parameters,rules[a[cursor+3]]):grid.role?.(x,y,z))
    a[start]=after.ground??NO_SURFACE
    a[start+1]=after.water??NO_SURFACE
    a[start+2]=after.top??NO_SURFACE
   }
   a[256]=a.length
   tile.columns=Int32Array.from(a)
   const biomes=new Map<string,number>(),cells:number[]=[]
   for(const [idx,id] of [...b.biomes].sort(([a],[b])=>a-b)){
    cells.push(idx>>11,(idx&2047)-1024,code(biomes,id))
    stats.biomes++;estimated++
   }
   tile.biomePalette=[...biomes.keys()]
   tile.biomes=Int32Array.from(cells)
   if(!estimated)continue
   if(!options.snapshot){
    const before:number[]=[]
    for(let i=0;i<256;i++){
     const x=cx*16+(i&15),z=cz*16+(i>>4)
     for(let j=a[i]+3;j<a[i+1];j+=4)for(let y=a[j];y<=a[j+1];y++){
      const state=grid.block(x,y,z)
      if(!state)throw Error('无法保留笔触原值 '+[x,y,z].join())
      const ix=code(b.palette,state)
      if(before.length&&before[before.length-1]===ix)before[before.length-2]++
      else before.push(1,ix)
     }
    }
    if(before.length){
     tile.palette=[...b.palette.keys()]
     tile.originals=Int32Array.from(before)
    }
    if(cells.length){
     const previous=new Int32Array(cells.length/3)
     for(let j=0;j<cells.length;j+=3){
      const x=cx*16+(cells[j]&3)*4,y=cells[j+1]*4,z=cz*16+(cells[j]>>2)*4
      const id=grid.biome(x,y,z)
      if(!id)throw Error('无法保留群系原值 '+[x,y,z].join())
      previous[j/3]=code(biomes,id)
     }
     tile.biomePalette=[...biomes.keys()]
     tile.originalBiomes=previous
    }
   }
   if(estimated>1000000)throw Error('单个自然区块超出预算，请缩小高度范围')
   let batch=stats.batches.at(-1)
   if(!batch||batch.chunks===32||batch.writes+b.attempts>1250000||batch.estimated+estimated>1000000){
    batch={writes:0,chunks:0,estimated:0}
    stats.batches.push(batch)
   }
   batch.writes+=b.attempts;batch.estimated+=estimated;batch.chunks++
   layer.chunks.push(tile)
  }
  stats.chunks=layer.chunks.length
  options.onProgress?.('逐列核对地层与保护范围',entries.length,entries.length)
  check()
  const item:Terrain={kind:'terrain',id:options.id??uid(),name:options.name,nature:layer,
   x:area.minX,z:area.minZ,y:area.minY,width:area.maxX-area.minX+1,depth:area.maxZ-area.minZ+1,
   min:area.minY,max:area.maxY,heights:new Uint16Array(1),sourceWidth:1,sourceDepth:1,
   invert:false,sea:area.minY,water:false,material:'minecraft:grass_block'}
  if(stats.chunks)valid(item)
  return {item:stats.chunks?item:undefined,stats,ready:!failed&&stats.chunks>0}
 }
 return {sink,finish}
}
