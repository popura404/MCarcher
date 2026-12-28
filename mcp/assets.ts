import * as fs from 'node:fs/promises'
import path from 'node:path'
import {exportSchem,importTemplate,validateTemplate} from '../engine/index.ts'
import {readHeight} from '../world/height.cjs'
import {scanMods} from '../world/mods.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import type {World as WorldHandle} from '../world/index.cjs'
import {bounds,dims,key,touches,uid,valid,type Bounds,type CatalogData,type Project,type Terrain} from '../src/model'
import {indexHistory,restorePreview,within} from '../src/baseline'
import {groupItems,groupRoot,itemsBounds} from '../src/assembly'
import {verifyHistory} from '../src/verify'
import {validateCatalogData} from '../src/catalog-data'
import {loadCatalog,loadBiomeCatalog,stateResolver,baseBlocks} from '../src/registry'
import {compile,compileWorld} from '../src/compile-worker'
import {compileBundle} from '../src/patch-bundle'
import {isPatchLimit} from '../src/patch-size'
import {publishBundle} from '../world/patch-bundle.cjs'
import {PatchPreviews} from './patch-previews'

type Context={
 project:Project,world?:WorldHandle,signal:AbortSignal,patchPreviews?:PatchPreviews,
 input:(relative:string)=>Promise<string>,output:(relative:string)=>Promise<string>
}
type Args=Record<string,any>
type Result={result:Record<string,unknown>,project?:Project}
const MiB=1024*1024
const EDGE=29_999_983
function label(name:unknown){
 if(typeof name!=='string'||!name.trim()||name.length>128||/[\x00-\x1f\x7f]/.test(name))throw Error('名称须为 1–128 个可见字符')
 return name.trim()
}
function assertArea(area:Bounds){
 if(!area||![area.minX,area.maxX,area.minZ,area.maxZ].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=EDGE)||
   ![area.minY,area.maxY].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=4096)||dims(area).some(n=>n<1))
  throw Error('area 须为非空、含两端的整数方块坐标范围')
}
export async function bytes(file:string,limit:number,signal:AbortSignal){
 signal.throwIfAborted()
 const handle=await fs.open(file,'r')
 try{
  const stat=await handle.stat()
  if(!stat.isFile()||!stat.size||stat.size>limit*MiB)throw Error('资源须为非空文件，最大 '+limit+' MiB')
  // Read exactly the validated size even if a producer is still growing the file.
  const result=Buffer.allocUnsafe(stat.size)
  for(let at=0;at<stat.size;){
   signal.throwIfAborted()
   const {bytesRead}=await handle.read(result,at,Math.min(MiB,stat.size-at),at)
   if(!bytesRead)throw Error('读取期间输入文件发生变化')
   at+=bytesRead
  }
  return result
 }finally{await handle.close()}
}
function terrain(ctx:Context,a:Args,data:Uint8Array):Terrain{
 const {project:p,world}=ctx
 const image=readHeight(data)
 const y=a.y??p.ground
 const t:Terrain={
  id:uid(),kind:'terrain',name:label(a.name??path.parse(a.path).name),
  x:a.x??0,z:a.z??0,y,min:a.min??y,max:a.max??y+16,
  width:a.width??image.width,depth:a.depth??image.depth,heights:image.heights,
  sourceWidth:image.width,sourceDepth:image.depth,
  sampling:a.sampling??'linear',invert:a.invert??false,flipX:a.flipX??false,flipZ:a.flipZ??false,
  water:a.water??false,sea:a.sea??y,material:a.material??'minecraft:grass_block'
 }
 valid(t)
 const b=bounds(t)
 assertArea(b)
 if(typeof t.water!=='boolean'||b.minY<(world?.info.minY??-64)||b.maxY>(world?.info.maxY??319))
  throw Error('地形或水位超出世界高度范围')
 const id=stateResolver(p.catalog?.blocks)(t.material).split('[')[0]
 const record=(p.catalog?.blocks.length?p.catalog.blocks:baseBlocks).find(b=>b.id===id)
 if(!record||record.blockEntity)throw Error('地表材料须在实际目录注册，且不能含方块实体')
 return t
}

export async function importAsset(ctx:Context,a:Args){
 const {project:p,signal}=ctx
 signal.throwIfAborted()
 const file=await ctx.input(a.path)
 if(a.kind==='heightmap'){
  if(!/\.png$/i.test(file))throw Error('地形需要灰度 PNG 文件')
  const t=terrain(ctx,a,await bytes(file,128,signal))
  return {project:{...p,objects:[...p.objects,t]},result:{kind:a.kind,id:t.id,name:t.name,bounds:bounds(t),
    sourceWidth:t.sourceWidth,sourceDepth:t.sourceDepth,width:t.width,depth:t.depth}}
 }
 if(a.kind==='template'){
  if(!/\.(schem|litematic|nbt)$/i.test(file))throw Error('支持 .schem、.litematic 或 .nbt 投影')
  const t=await importTemplate(await bytes(file,64,signal),path.basename(file))
  t.name=label(a.name??t.name)
  validateTemplate(t)
  return {project:{...p,library:[...p.library,t]},result:{kind:a.kind,index:p.library.length,name:t.name,
    width:t.width,height:t.height,depth:t.depth,blocks:t.blocks.length/2,warnings:t.warnings.slice(0,8)}}
 }
 // Static JAR resources are search hints only. Only the game catalog grants
 // registration. Never execute mod code or include absolute source locations.
 const old=p.catalog
 const names={...old?.names},hints={...old?.hints},terms={...old?.terms},aliases=new Set(old?.aliases)
 let blocks=old?.blocks??[],biomes=old?.biomes,scanned=0,warnings=0
 if(a.kind==='catalog'){
  if(!/\.json$/i.test(file))throw Error('Forge 方块目录必须是 JSON')
  const data=await bytes(file,64,signal)
  let json
  try{json=JSON.parse(data.toString('utf8'))}catch{throw Error('Forge 方块目录不是有效 JSON')}
  if(json?.blocks?.length>100_000)throw Error('Forge 目录最多 100000 个方块')
  biomes=loadBiomeCatalog(json)
  blocks=[...loadCatalog(json).values()].map(({id,name,defaultState,blockEntity,properties,physics})=>{
   names[id]=names[id]??name??id.split(':')[1]
   return {id,name,defaultState,blockEntity,properties,...(physics?{physics}:{})}
  })
 }else if(a.kind==='mods'){
  if(a.paths!==undefined&&(!Array.isArray(a.paths)||a.paths.length>63))throw Error('每次最多扫描 64 个模组路径')
  const seen=new Set<string>()
  for(const rel of new Set<string>([a.path,...a.paths??[]])){
   signal.throwIfAborted()
   const target=rel===a.path?file:await ctx.input(rel)
   const info=await fs.stat(target)
   if(!info.isDirectory()&&(!info.isFile()||!/\.(jar|zip)$/i.test(target)))throw Error('请提供 .jar、.zip 或模组目录')
   const scan=await scanMods(target)
   // Avoid returning arbitrary exception text from archive readers.
   warnings+=scan.warnings.filter(s=>s.includes('：')||s.includes('上限')).length
   for(const b of scan.blocks){
    if(seen.has(b.id))continue
    seen.add(b.id)
    if(++scanned>100_000)throw Error('单次扫描最多 100000 个方块')
    names[b.id]=b.name||names[b.id]||b.id.split(':')[1]
    if(b.aliases?.length)terms[b.id]=b.aliases;else delete terms[b.id]
    if(b.defaultState)hints[b.id]=b.defaultState;else delete hints[b.id]
    if(b.inferred)aliases.add(b.id);else aliases.delete(b.id)
   }
  }
  if(!scanned)throw Error('未找到可读取的 blockstates。动态注册方块请导入 Forge 目录。')
 }else throw Error('未知资源类型')
 const catalog:CatalogData={blocks,...(biomes?{biomes}:{}),names,hints,terms,aliases:[...aliases]}
 validateCatalogData(catalog)
 const result=a.kind==='mods'?{kind:a.kind,scanned,warnings,registration:'unchanged'}:{kind:a.kind,registered:blocks.length}
 return {project:{...p,catalog},result}
}

async function writeNew(target:string,data:string|Uint8Array,signal:AbortSignal){
 signal.throwIfAborted()
 const handle=await fs.open(target,'wx',0o600)
 const owner=await handle.stat({bigint:true})
 let complete=false
 try{
  await handle.writeFile(data,{signal})
  await handle.sync()
  complete=true
 }finally{
  await handle.close()
  if(!complete){
   const stat=await fs.lstat(target,{bigint:true}).catch(()=>null)
   if(stat?.ino===owner.ino&&stat.dev===owner.dev&&!stat.isSymbolicLink())await fs.unlink(target).catch(()=>{})
  }
 }
}

export async function exportDesign(ctx:Context,a:Args):Promise<Result>{
 const {project:p,world,signal}=ctx
 const {format,id}=a,dryRun=a.dryRun===true
 signal.throwIfAborted()
 if(!['patch','bundle','world','schem','verify'].includes(format))throw Error('未知导出格式')
 if(p.world&&!world)throw Error('必须先连接工程的原存档')
 if(format==='world'&&world)throw Error('仅平地工程能生成独立存档，关联工程请导出 patch')
 if(a.spawn!==undefined){
  if(format!=='world')throw Error('仅生成新世界时可指定出生位置')
  if(!a.spawn||![a.spawn.x,a.spawn.z].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=EDGE))
   throw Error('出生位置须为世界边界内的整数坐标')
 }
 if(a.area!==undefined)assertArea(a.area)
 if(format!=='verify'&&!dryRun){
  if(typeof a.path!=='string'||!a.path)throw Error('写入需要提供新路径 path')
  if(format==='patch'&&!/\.json$/i.test(a.path)||format==='schem'&&!/\.schem$/i.test(a.path))throw Error('施工包和投影须使用 .json 和 .schem 扩展名')
 }
 const area:Bounds|undefined=a.area
 const selected=id!==undefined
 const target=selected?p.objects.find(o=>o.id===id&&!o.hidden):undefined
 if(selected&&!target)throw Error('找不到可见对象')
 const items=target?groupItems(p.objects,target):p.objects.filter(o=>!o.hidden)
 if(world){
  // Refresh before comparing against a game that may have saved since open.
  await world.invalidate()
  const {name,dimension,dataVersion}=world.info
  if(dataVersion!==3465||p.world&&(name!==p.world.name||dimension!==p.world.dimension||dataVersion!==p.world.dataVersion))
   throw Error('存档名称、版本或维度不匹配，请重新核对关联世界')
 }
 const read=async(coords:number[][])=>{
  signal.throwIfAborted()
  const chunks=await world!.getChunks(coords.map(([x,z])=>[x,z]),true)
  signal.throwIfAborted()
  return chunks
 }
 const catalog=p.catalog?.blocks
 if(format==='verify'){
  if(!world||!p.patches.length)throw Error('需要关联世界且有已导出的施工记录')
  if(selected||area)throw Error('verify 核验工程全部施工记录，不接受 id 或 area')
  const {patches,...stats}=await verifyHistory(p.patches,read,catalog)
  return {result:{format,dryRun,...stats},...(!dryRun?{project:{...p,patches}}:{})}
 }
 const hidden=p.objects.filter(o=>o.hidden).map(o=>o.id)
 const name=label(a.name??(target?groupRoot(p.objects,target).name:p.name))
 const warnings:string[]=[]
 if(area&&selected){
  const b=itemsBounds(items)
  if(!within(area,b.minX,b.minY,b.minZ)||!within(area,b.maxX,b.maxY,b.maxZ))
   warnings.push('选区裁剪了部分对象或联动构件。')
  const ids=new Set(items.map(o=>o.id))
  if((format==='patch'||format==='bundle')&&p.patches.some(h=>[h.changes,h.biomes?.changes??[]].some(rows=>rows.some(([x,y,z,,,,i])=>ids.has(h.ids[i??0])&&!within(area,x,y,z)))))
   warnings.push('选区外的旧位置保留施工历史，请按需另行导出。')
 }
 if(format==='schem'){
  if(!area&&!selected&&items.length!==1)throw Error('导出投影须指定对象 id 或矩形 area')
  const box=area??itemsBounds(items)
  assertArea(box)
  if(selected&&!items.some(o=>touches(box,bounds(o))))throw Error('选区与目标对象不相交')
  // An explicit object is portable in isolation. A world selection captures
  // underlying blocks too, restoring edited positions on private copies only.
  const base=area&&!selected?world:undefined
  const history=base&&p.patches.length?indexHistory(p.patches):undefined
  const hiddenIds=new Set(hidden)
  const capture=await compile({op:'capture',items,zones:p.zones,world:base?.info,old:[],area:box,name,catalog,
   flat:area&&!selected&&!world?p.ground:undefined},async coords=>{
   const chunks=await read(coords)
   if(!history)return chunks
   return chunks.map(c=>{
    const rows=c&&history.get(key(c.cx,c.cz))
    if(!c||!rows)return c
    const copy=structuredClone(c)
    restorePreview(copy,rows,hiddenIds,p.zones,base!.info.minY)
    return copy
   })
  })
  if(!('blocks' in capture))throw Error('无法提取投影')
  const data=await exportSchem(capture)
  if(!dryRun)await writeNew(await ctx.output(a.path),data,signal)
  return {result:{format,dryRun,...(!dryRun?{path:a.path}:{}),bounds:box,bytes:data.byteLength,warnings:[...warnings,...capture.warnings]}}
 }
 if(format==='world'){
  const {patches,modIds,modBiomes,problems,records:_,...stats}=await compileWorld({items,zones:p.zones,area,name,catalog,biomeCatalog:p.catalog?.biomes,flat:p.ground},false,signal)
  signal.throwIfAborted()
  const result={format,dryRun,...stats,batches:patches.length,valid:!problems.length,warnings}
  if(problems.length)return {result:{...result,issues:problems.slice(0,12),issueCount:problems.length}}
  const dest=dryRun?undefined:await ctx.output(a.path)
  const location=dest?{parent:path.dirname(dest),folder:path.basename(dest)}:{dryRun:true as const}
  const used=new Set(modIds)
  const modBlocks=catalog?.filter(b=>used.has(b.id))
  const spawn=a.spawn&&{x:a.spawn.x,z:a.spawn.z}
  const {path:outputPath,...summary}=await createFlatWorld({...location,name,ground:p.ground,spawn,patch:patches,modBlocks,modBiomes,signal})
  return {result:{...result,...summary,...(!dryRun?{path:a.path}:{}),mods:[...new Set([...modIds,...modBiomes].map(id=>id.split(':')[0]))]}}
 }
 const query={op:'patch',items,zones:p.zones,world:world?.info,old:world?p.patches:[],
   hidden,single:selected,scene:selected?p.objects:undefined,area,name,catalog,biomeCatalog:p.catalog?.biomes,inspect:true}
 async function batch(){
  const {parts,history,count,biomeCount,instructions}=await compileBundle(query,read,signal)
  const previews=ctx.patchPreviews??=new PatchPreviews()
  const summary=parts.map(({name,count,biomeCount,text,chunks})=>({name,count,biomeCount,chunks,bytes:Buffer.byteLength(text)}))
  const result={format:'bundle',dryRun,count,biomeCount,parts:summary,apply:summary.map(p=>p.name),
   undo:summary.map(p=>p.name).reverse(),valid:true,warnings}
  const stale=previews.checkBundle(target?groupRoot(p.objects,target).id:undefined,area,parts,dryRun)
  if(stale||!dryRun&&format!=='bundle')return {result:{...result,valid:false,...stale,requiresBundle:true,
   warnings:[...warnings,'请用 format=bundle 和 dryRun=true 复查整组，再指定新的输出目录。']}}
  if(dryRun)return {result}
  await publishBundle(await ctx.output(a.path),{parts,instructions},signal)
  return {result:{...result,path:a.path},project:{...p,patches:history}}
 }
 if(format==='bundle')return batch()
 let report
 try{report=await compile(query,read)}
 catch(e){
  if(!world||!isPatchLimit(e))throw e
  warnings.push('单包超限，已分批预检。请用 format=bundle 写入新目录，逐包复核并按逆序回退。')
  return batch()
 }
 signal.throwIfAborted()
 if('conflicts' in report&&report.conflicts){
  const {count,rows}=report.conflicts
  return {result:{format,dryRun,valid:false,conflicts:count,examples:rows.slice(0,8),warnings}}
 }
 if(!('text' in report)||!report.text||!report.history)throw Error('未生成有效施工包')
 const {text,count,skipped,deferred,replace,air,restored,chunks,problems,history}=report
 if(deferred)warnings.push(deferred+' 格由其他设计接管，本包不修改。请通过对应对象或整个工程导出。')
 const result={format,dryRun,count,biomeCount:report.biomeCount,skipped,deferred,replace,air,restored,chunks,valid:!problems.length,warnings}
 if(problems.length)return {result:{...result,issues:problems.slice(0,12),issueCount:problems.length}}
 if(world){
  const previews=ctx.patchPreviews??=new PatchPreviews()
  const stale=previews.check(target?groupRoot(p.objects,target).id:undefined,area,text,dryRun)
  if(stale)return {result:{format,dryRun,...stale,warnings:[...warnings,'施工范围内的存档方块或群系自预检后发生变化。请重新预检并核对改动后再导出。']}}
 }
 if(!dryRun)await writeNew(await ctx.output(a.path),text,signal)
 return {result:{...result,bytes:Buffer.byteLength(text),...(!dryRun?{path:a.path}:{})},
   ...(!dryRun&&world?{project:{...p,patches:history}}:{})}
}
