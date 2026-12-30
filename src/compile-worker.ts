import {design,bounds,dims,hit,lengthOf,readBlock,key,type Item,type Zone,type World,type Chunk,type HistoryPatch} from './model'
import {AIR,captureTemplate,exportSchem,importTemplate,canonicalState,type Bounds} from '../engine/index.ts'
import {bearingY,terrainBase} from '../engine/foundation.ts'
import {materialResolver} from './terrain/properties'
import {columnIssue,supportMessage} from './entrance-support'
import {baseBlocks,stateResolver,type BlockInfo} from './registry'
import {biomePatch} from './terrain/biome-patch'
import {estimatedNature} from './terrain/store'
import {cost as designCost} from './design-limits'
import {mergeBaseline,within} from './baseline'
import {otherOwners} from './patch-owners'
import {itemsBounds} from './assembly'
import {verifyHistory} from './verify'
import type {Emit} from '../engine/model.ts'
import {isAir} from '../engine/states.ts'
import {breaksDoor,type Clash,type Confirmed} from './conflicts'
import {groundBlock} from './eyedropper'
import {gzipText,worldBatches} from './world-batches'
import {compileBundle} from './patch-bundle'
const CUTOFF=500000
export type Query={op:string;items:Item[];scene?:Item[];zones:Zone[];world?:Pick<World,'minY'|'maxY'|'dimension'>;old:HistoryPatch[];name:string;area?:Bounds;catalog?:BlockInfo[];biomeCatalog?:string[];single?:boolean;hidden?:string[];flat?:number;inspect?:boolean;confirmed?:Confirmed;allowEmpty?:boolean}
type Palette=Map<string,number>
let answer:(arg:(Chunk|null)[])=>void
const ask=(coords:number[][])=>new Promise<(Chunk|null)[]>(resolve=>{answer=resolve;postMessage({ask:coords})})
function id(p:Palette,state:string){
 if(!p.has(state))p.set(state,p.size)
 if(p.size>65536)throw Error('方块种类超过施工包上限，请按区域拆分')
 return p.get(state)!
}
function protectedAt(zones:Zone[],x:number,y:number,z:number){
 return zones.some(q=>hit(q,x,z)&&y>=q.minY&&y<=q.maxY)
}
function requireWholeMove(o:Item|undefined,area:Bounds|undefined,verify:Emit){
 if(o?.kind!=='prefab'||!o.manual||o.hidden||o.selectionMove===false)return
 // Old manual projections have no operation tag. A mix of air and solid
 // writes can represent a move, even after the user renamed the projection.
 const legacy=o.selectionMove===undefined
 if(legacy&&(!o.includeAir||!o.template.palette.some(isAir)||o.template.palette.every(isAir)))return
 const b=bounds(o)
 if(area&&(!within(area,b.minX,b.minY,b.minZ)||!within(area,b.maxX,b.maxY,b.maxZ))){
  const why=legacy?'旧版手动投影含清除和放置操作，可能来自移动选区':'移动选区不可分段导出'
  throw Error(why+'（'+o.id+'）。请同时包含源区和目标区，范围 '+[b.minX,b.minY,b.minZ].join(', ')+' 至 '+[b.maxX,b.maxY,b.maxZ].join(', '))
 }
 // A zone or a later manual edit can mask one end even in an uncropped
 // export. Check the sparse writes themselves, never the empty gap.
 design([o],verify)
}
function cost(o:Item){
 if(o.kind==='road'&&o.network||o.kind==='building'&&o.entranceDesign)return designCost(o)
 if(o.kind==='road')return (lengthOf(o)+o.points.length)*(o.width+2*o.sidewalk+4)*(1+(o.clearance||0)+(o.foundation||0))
 if(o.kind==='prefab')return o.template.blocks.length/2
 if(o.kind==='terrain'&&o.nature)return estimatedNature(o.nature)
 return dims(bounds(o)).reduce((a,b)=>a*b)
}
export async function compile({op,items,scene,zones,world,old,name,area,catalog,biomeCatalog,single,hidden,flat,inspect,confirmed,allowEmpty}:Query,read=ask){
 if(op==='verify')return verifyHistory(old,read,catalog)
 const resolve=stateResolver(catalog)
 const equal=(a:string,b:string)=>a===b||resolve(a)===resolve(b)
 const coords=new Map<string,number[]>(),states:Palette=new Map()
 const schem=op==='schem',capture=op==='capture'
 let skipped=0
 if(capture){
  if(!area)throw Error('提取投影需要选区')
  const size=dims(area)
  if(![area.minX,area.maxX,area.minY,area.maxY,area.minZ,area.maxZ].every(Number.isSafeInteger)||
     size.some(n=>n<1)||area.minX< -29999983||area.minZ< -29999983||area.maxX>29999983||area.maxZ>29999983)
   throw Error('提取范围无效或超过世界边界')
  if((world||flat!==undefined)&&(area.minY<(world?.minY??-64)||area.maxY>(world?.maxY??319)))throw Error('提取范围超出维度高度')
  const count=size.reduce((a,b)=>a*b)
  if(count<1||count>4194304)throw Error('选区过大，请分段保存投影（单个投影上限 419 万格）')
  const base=new Map<string,Chunk>()
  let entities=0
  if(world){
   const ids=[]
   for(let x=area.minX>>4;x<=area.maxX>>4;x++)for(let z=area.minZ>>4;z<=area.maxZ>>4;z++){
    if(ids.length>=512)throw Error('单次采集最多覆盖 512 个区块')
    ids.push([x,z])
   }
   for(let i=0;i<ids.length;i+=32){
    const batch=ids.slice(i,i+32),chunks=await read(batch)
    for(const [j,[cx,cz]] of batch.entries()){
     const c=chunks[j]
     if(!c||c.partial||c.cx!==cx||c.cz!==cz||!c.sections)
      throw Error('选区含未完整生成区块或缺少详细数据，无法提取 '+[cx,cz].join())
     for(const e of c.blockEntities??[])if(within(area,e.x,e.y,e.z))entities++
     base.set(key(cx,cz),c)
    }
   }
  }
  const edits=new Map<string,string>()
  // Match clipboard sampling for a map selection. Portable objects retain
  // their authored states without consulting any underlying map.
  design(items,(x,y,z,s)=>{
   if(!protectedAt(zones,x,y,z))edits.set([x,y,z].join(),world||flat!==undefined?resolve(s):s)
  },area)
  const template=captureTemplate(name,area,(x,y,z)=>{
   const state=edits.get([x,y,z].join())??(world?readBlock(base.get(key(x>>4,z>>4))!,x,y,z):
    flat===undefined?AIR:groundBlock(flat,y))
   if(!state)throw Error('选区缺少方块状态，无法提取 '+[x,y,z].join())
   return state
  })
  if(entities)template.warnings.unshift('选区含 '+entities+' 个方块实体。投影仅保存方块状态，未复制其附加数据。')
  return template
 }
 if(items.reduce((n,o)=>n+cost(o),0)>4800000&&!area)throw Error('生成范围较大，请先圈选分段施工，工程总面积不受此限制')
 if(op!=='worldBatch'&&area&&dims(area).reduce((a,b)=>a*b)>8000000&&items.reduce((n,o)=>n+cost(o),0)>4800000)throw Error('本次范围过大，请缩小选区或高度')
 const owners=new Map(items.map((o,i)=>[o.id,i]))
 const foundation=items.some(o=>o.kind==='building'&&o.entranceDesign)?materialResolver(catalog):undefined
 const bottom=new Set<string>()
 let owner=0
 const emit:Emit=(x,y,z,s)=>{
  const b=items[owner]
  if(protectedAt(zones,x,y,z)){
   if(b.kind==='building'&&b.entranceDesign)throw Error('建筑或门廊被保护区截断 '+[x,y,z].join())
   skipped++;return
  }
  if(b.kind==='building'&&b.entranceDesign&&y<=b.y&&y===bearingY(b,x,z))bottom.add([x,y,z].join())
  if(x< -29999983||x>29999983||z< -29999983||z>29999983||y<(world?.minY??-64)||y>(world?.maxY??319))throw Error('超出维度高度或世界边界 '+[x,y,z].join())
  const pos=[x,y,z].join(),prev=coords.get(pos)
  const prior=prev&&items[prev[4]]
  if(prior?.kind==='building'&&y<=prior.y&&terrainBase(prior)&&prior!==b)
   throw Error('住宅台基被后写对象覆盖 '+pos)
  coords.set(pos,[x,y,z,id(states,s),owner])
  if(coords.size>(schem?4194304:1250000))throw Error('请缩小施工选区，或一次只导出部分对象')
 }
 emit.source=s=>{owner=owners.get(s)!}
 design(items,emit,area||undefined)
 const names=[...states.keys()]
 if(schem){
  const b=area??itemsBounds(items)
  return exportSchem(captureTemplate(name,b,(x,y,z)=>{
    const row=coords.get([x,y,z].join());return row?names[row[3]]:AIR
  }))
 }
 const claimed=single&&scene?otherOwners(scene,coords,owners,old,area):undefined
 if(claimed)for(const pos of claimed)coords.delete(pos)
 const bio=biomePatch(items,scene,old,owners,{area,single,zones,hidden},world,biomeCatalog)
 const deferred=(claimed?.size??0)+bio.deferred
 skipped+=bio.skipped
 const {prior:previous,keep}=mergeBaseline(old,coords,owners,{area,single,zones,hidden,claimed},s=>id(states,s))
 const byChunk=new Map<string,number[][]>()
 for(const r of coords.values()){
  const k=key(r[0]>>4,r[2]>>4)
  if(!byChunk.has(k))byChunk.set(k,[])
  byChunk.get(k)!.push(r)
 }
 for(const k of bio.groups.keys())if(!byChunk.has(k))byChunk.set(k,[])
 if(!byChunk.size)throw Error(deferred?'目标已由其他设计接管，请复核整个工程后导出':'没有可施工方块，请检查选区和保护范围')
 // Forge resolves every palette entry before it reads the changed cells.
 // Keep untouched and historical states out of the exported patch.
 const palette:Palette=new Map(),patchPalette:Palette=new Map(),changes:number[][]=[],tracked:number[][]=[]
 const table=[...states.keys()]
 const ids=[...byChunk.keys()]
 const rows:Clash[]=[]
 const checkedMoves=new Set<number>()
 let conflicts=0,first='',air=0,replace=0,restored=0
 for(let i=0;i<ids.length;i+=24){
  const group=ids.slice(i,i+24)
  const chunks=world?await read(group.map(s=>s.split(',').map(Number))):[]
  group.forEach((k,j)=>{
   const c=chunks[j]
   if(world&&(!c||c.partial||key(c.cx,c.cz)!==k))throw Error('区块 '+k+' 未完整生成。请先到游戏里生成并保存，或缩小选区')
   bio.visit(k,c,row=>{
    if(inspect&&rows.length<128)rows.push(row)
    conflicts++;if(!first)first='群系 '+[row.x,row.y,row.z]
   })
   if(changes.length+bio.changes.length>CUTOFF)throw Error('单包超过 50 万处修改，请按选区分批')
   const protect=new Set(c?.blockEntities.map(p=>[p.x,p.y,p.z].join()))
   for(const [x,y,z,n,source] of byChunk.get(k)!){
    const state=resolve(table[n]),pos=[x,y,z].join(),prev=previous.get(pos)
    const now=c?readBlock(c,x,y,z):null
    // A linked project may have changed since review. Read the actual
    // bearing layers under each new plinth, accounting for authored fill
    // and old-footprint restorations in the very same patch.
    if(foundation&&bottom.has(pos)&&(c||flat!==undefined)){
     const problem=columnIssue(x,y,z,foundation,(x,h,z)=>{
      if(c&&h<world!.minY)return {state:undefined}
      const at=[x,h,z].join(),row=coords.get(at)
      const state=row?table[row[3]]:c?readBlock(c,x,h,z):groundBlock(flat!,h)
      return {state,blockEntity:protect.has(at)}
     })
     if(problem)throw Error(supportMessage(problem))
    }
    if(world&&!now)throw Error('原存档缺少方块状态，无法核对 '+pos)
    const target=id(palette,state)
    if(now&&(equal(state,now)||state===AIR&&isAir(now))){
     if(prev&&!equal(state,prev.original))tracked.push([x,y,z,target,id(palette,prev.original),target,source])
     continue
    }
    // Only final writes count. Cropping an unrelated object in the gap of a
    // sparse move, or reading a previously applied move, must remain possible.
    if(op==='patch'&&!checkedMoves.has(source)){
     requireWholeMove(items[source],area,(x,y,z,expected)=>{
      const k=[x,y,z].join(),final=coords.get(k)
      if(final&&equal(table[final[3]],expected))return
      const reason=final?'被后续修改覆盖':claimed?.has(k)?'已由其他对象接管':'位于保护区内'
      throw Error('移动选区（'+items[source].id+'）在 '+k+' 的方块'+reason+'。为避免只施工一端，请核对源区和目标区后重新预检。')
     })
     checkedMoves.add(source)
    }
    const external=!!(now&&prev&&!equal(prev.wanted,now)&&(!prev.observed||!equal(prev.observed,now)))
    const broken=(state.includes('_door[')||now?.includes('_door['))&&breaksDoor(now?resolve(now):AIR,state,dy=>{
     const other=coords.get([x,y+dy,z].join())
     return other?resolve(table[other[3]]):c?resolve(readBlock(c,x,y+dy,z)):AIR
    })
    const kind=protect.has(pos)?'entity':broken?'door':external&&confirmed?.[pos]!==now?'changed':undefined
    if(kind){
     if(inspect&&rows.length<128)rows.push({x,y,z,kind,actual:now||AIR,previous:prev?.wanted,next:state})
     conflicts++;if(!first)first=pos;continue
    }
    if(now&&!isAir(now)&&!isAir(state))replace++
    if(prev&&equal(prev.original,state))restored++
    if(isAir(state))air++
    changes.push([x,y,z,id(patchPalette,state),now?id(patchPalette,now):-1])
    if(now)tracked.push([x,y,z,target,id(palette,external?now:(prev?.original??now)),id(palette,now),source])
    else if(flat!==undefined){
     const before=groundBlock(flat,y)
     if(!equal(state,before))tracked.push([x,y,z,target,id(palette,before),target,source])
    }
    if(changes.length+bio.changes.length>CUTOFF)throw Error('单包超过 50 万处修改，请按选区分批')
   }
  })
 }
 if(conflicts&&inspect)return {conflicts:{count:conflicts,rows}}
 if(conflicts)throw Error('发现 '+conflicts+' 处外部修改、方块实体或不完整的门，首处位于 '+first+'。已停止导出，请保护这些位置或修改设计')
 if(!changes.length&&!bio.changes.length&&!allowEmpty)throw Error('目标范围已与设计一致，无需重复施工')
 const data={...bio.data(),format:bio.changes.length?'mc-map-patch-2':'mc-map-patch-1',dimension:world?.dimension||'minecraft:overworld',dataVersion:3465,palette:[...patchPalette.keys()],changes}
 const registry=new Map((catalog?.length?catalog:baseBlocks).map(b=>[b.id,b]))
 const invalid=data.palette.map(s=>{
  const id=s.split('[')[0],entry=registry.get(id)
  return !entry?id+' · 目录缺失':entry.blockEntity?id+' · 含方块实体':null
 })
 const problems=new Map<string,{state:string,x:number,y:number,z:number,count:number}>()
 for(const [x,y,z,next,before] of changes)for(const ix of [next,before]){
  const state=invalid[ix]
  if(!state)continue
  if(!problems.has(state))problems.set(state,{state,x,y,z,count:0})
  problems.get(state)!.count++
 }
 for(const [id,issue] of bio.missing){
  if(op==='worldBatch')throw Error('缺少群系目录依赖 '+id+'，此分区共 '+issue.count+' 处，首处 '+[issue.x,issue.y,issue.z].join(', '))
  problems.set('biome:'+id,issue)
 }
 const text=JSON.stringify(data)
 if(text.length>64*1024*1024/3&&new TextEncoder().encode(text).length>64*1024*1024)throw Error('施工包超过 64 MiB，请分区导出')
 return {text,count:changes.length+bio.changes.length,biomeCount:bio.changes.length,problems:[...problems.values()],air,skipped,deferred,replace,restored:restored+bio.restored,chunks:ids.length,history:[...keep,...bio.keep,{...bio.record(),ids:[...owners.keys()],status:'pending' as const,changes:tracked,palette:[...palette.keys()]}]}
}
type WorldInput=Pick<Query,'items'|'zones'|'area'|'catalog'|'biomeCatalog'|'name'>&{flat:number}
export type WorldReport=Awaited<ReturnType<typeof compileWorld>>
export async function compileWorld(input:WorldInput,linkable=false,signal?:AbortSignal){
 const {items,zones,area,catalog,biomeCatalog,name,flat}=input
 const plan=worldBatches(items,zones,area,signal)
 const patches:Uint8Array<ArrayBuffer>[]=[],records:Uint8Array<ArrayBuffer>[]=[]
 const modIds=new Set<string>(),modBiomes=new Set<string>()
 const problems=new Map<string,{state:string,x:number,y:number,z:number,count:number}>()
 let count=0,chunks=0,air=0,bytes=0,biomeCount=0
 for(const box of plan.boxes){
  signal?.throwIfAborted()
  const part=await compile({op:'worldBatch',items,zones,area:box,catalog,biomeCatalog,flat,name,old:[]})
  if(!('text' in part)||!part.text||!part.history)throw Error('未生成有效分区施工包')
  count+=part.count;biomeCount+=part.biomeCount;chunks+=part.chunks;air+=part.air
  for(const issue of part.problems){
   const prev=problems.get(issue.state)
   if(prev)prev.count+=issue.count
   else problems.set(issue.state,issue)
  }
  const batch=part.history[0]
  for(const s of batch.biomes?.palette??[])if(!s.startsWith('minecraft:'))modBiomes.add(s)
  for(const state of batch.palette)if(!state.startsWith('minecraft:'))modIds.add(state.split('[')[0])
  const packed=await gzipText(part.text)
  bytes+=packed.byteLength
  if(bytes>256*1024*1024)throw Error('分区数据超过 256 MiB，请缩小生成范围')
  patches.push(packed)
  if(linkable)records.push(await gzipText(JSON.stringify(batch)))
 }
 if(chunks!==plan.chunks)throw Error('分区编译区块数与设计不符，已停止生成')
 return {patches,records,modIds:[...modIds],modBiomes:[...modBiomes],biomeCount,count,chunks,air,skipped:plan.skipped,
  deferred:0,replace:0,restored:0,problems:[...problems.values()]}
}
if(typeof self!=='undefined')self.onmessage=async({data})=>{
 if(data.reply){answer(data.reply);return}
 try{
  const result=data.op==='import'?await importTemplate(data.bytes,data.name):
   data.op==='world'?await compileWorld(data,!data.single):data.op==='bundle'?await compileBundle(data,ask):await compile(data)
  postMessage({result})
 }catch(e){postMessage({error:(e as Error).message})}
}
