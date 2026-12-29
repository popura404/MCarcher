'use strict'

// Plain data shared by the sandboxed renderer, the desktop host and MCP.
// File access lives in pack-host.cjs. Documents never supply code or paths.
const format='mcarcher-pack-1'
const generatorFormat='mcarcher-pack-2'
const slug=/^[a-z0-9]+(?:-[a-z0-9]+)*$/
const packVersionPattern=/^[-\w.+]{1,64}$/
const packDigestPattern=/^[a-f0-9]{64}$/
const generatorRefPattern=/^(?=[a-z0-9-]{1,64}\/)[a-z0-9]+(?:-[a-z0-9]+)*\/(?=[a-z0-9-]{1,64}@)[a-z0-9]+(?:-[a-z0-9]+)*@1$/
const keys=['format','id','title','version','documents','riverPresets']
const generatorKeys=['format','id','title','version','documents','generators']
const fields=['namespace','versions','aliases','keywords','suggestions','naming','variants']

// Only host-owned, versioned choices are allowed. In particular, no project
// identifiers, boundaries, gates, executable paths or precomputed writes.
const choice=(...values)=>value=>values.includes(value)
const int=(lo,hi)=>value=>Number.isSafeInteger(value)&&value>=lo&&value<=hi
const plain=value=>!!value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype
const optional=map=>value=>plain(value)&&Object.keys(value).length>0&&
 Object.keys(value).every(key=>Object.hasOwn(map,key)&&map[key](value[key]))
const defaults=optional({
 era:choice('factory','nineties','garden','tower','renewal'),
 counts:optional({warehouse:choice(0),residential:int(1,32),shop:choice(0)}),
 estate:optional({
  layout:choice('rows','staggered'),crowding:int(0,100),minGap:int(1,32),greenReservePercent:int(0,100),
  building:optional({width:int(11,31),depth:int(11,31),floors:int(1,48),plinthHeight:int(0,4)}),
  wall:optional({style:choice('brick','rail','hedge'),height:int(2,12),thickness:int(1,3),postEvery:int(3,12)}),
  walk:optional({mainWidth:choice(3,5,7),branchWidth:int(2,5),surface:choice('plain','brick','stone')})
 })
})
function validateGeneratorDefaults(value){
 if(!defaults(value))throw Error('小区生成器默认参数含未知字段、类型错误或数值超出范围')
 const walk=value.estate?.walk
 const main=walk?.mainWidth??(value.era==='garden'||value.era==='tower'?5:3)
 if(walk?.branchWidth>main)throw Error('小区生成器支路宽度不能超过主路宽度')
}
function generators(entries){
 if(!Array.isArray(entries)||!entries.length||entries.length>32)throw Error('参数包须包含 1 至 32 个小区生成器')
 const ids=new Set()
 for(const e of entries){
  if(!plain(e)||Object.keys(e).some(k=>!['type','version','id','defaults'].includes(k))||
     e.type!=='estate'||e.version!==1||typeof e.id!=='string'||e.id.length>64||!slug.test(e.id))
   throw Error('仅支持 estate 版本 1 的小区生成器，请核对编号和字段')
  if(ids.has(e.id))throw Error('扩展包内的生成器编号重复 '+e.id)
  ids.add(e.id)
  validateGeneratorDefaults(e.defaults)
 }
}
function adapterOf(manifest){
 if(!manifest.namespace)return
 const adapter={format:'mcarcher-adapter-1',title:manifest.title}
 for(const key of fields)if(Object.hasOwn(manifest,key))adapter[key]=manifest[key]
 return adapter
}
function checkRiverEntries(entries){
 if(!Array.isArray(entries)||!entries.length||entries.length>64)throw Error('每个扩展包需要 1 至 64 个河道预设')
 const names=new Set()
 for(const e of entries){
  if(!e||Object.getPrototypeOf(e)!==Object.prototype||Object.keys(e).some(k=>k!=='name'&&k!=='segment')||
     typeof e.name!=='string'||!e.name||e.name.trim()!==e.name||e.name.length>48||
     /[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(e.name)||
     !e.segment||Object.getPrototypeOf(e.segment)!==Object.prototype)throw Error('请检查河道预设名称与河段数据')
  if(names.has(e.name))throw Error('河道预设重名 '+e.name)
  names.add(e.name)
 }
}
function validateManifest(m,files,validateAdapter,parse){
 if(!plain(m)||m.format!==format&&m.format!==generatorFormat||
    typeof m.id!=='string'||m.id.length>64||!slug.test(m.id)||/^(con|aux|nul|prn|com\d|lpt\d)$/.test(m.id))
  throw Error('扩展包格式或编号无效')
 if(typeof m.title!=='string'||m.title.trim()!==m.title||!m.title||m.title.length>100||
    /[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(m.title))throw Error('扩展包名称无效')
 const v2=m.format===generatorFormat
 if((v2||m.version!==undefined)&&(typeof m.version!=='string'||!packVersionPattern.test(m.version)))throw Error('扩展包版本无效')
 if(v2){
  if(Object.keys(m).some(k=>!generatorKeys.includes(k)))throw Error('参数包包含不支持的清单字段')
  generators(m.generators)
 }else{
  for(const key of Object.keys(m))if(!keys.includes(key)&&!(m.namespace&&fields.includes(key)))
   throw Error('扩展包字段无效 '+key.slice(0,64))
  if(m.namespace)validateAdapter(adapterOf(m))
  if(m.riverPresets!==undefined)checkRiverEntries(m.riverPresets)
 }
 const docs=m.documents===undefined?[]:m.documents
 if(!Array.isArray(docs)||docs.length>64||(!docs.length&&!v2&&!m.namespace&&!m.riverPresets)||new Set(docs).size!==docs.length||
    Object.keys(files).length!==docs.length)throw Error('请核对扩展包的 documents 清单')
 const names=new Set()
 for(const file of docs){
  if(typeof file!=='string'||!/^[a-zA-Z0-9_-]{1,64}\.md$/i.test(file)||!Object.hasOwn(files,file)||typeof files[file]!=='string')
   throw Error('扩展包文档必须是同目录的 Markdown 文件')
  if(!parse)continue
  const {name}=parse(files[file])
  if(names.has(name))throw Error('扩展包内的文档编号重复 '+name)
  names.add(name)
 }
 return [...names]
}

let installed
function setPacks(packs){installed=packs}
function packList(){return installed}
function listGenerators(packs=installed??[]){
 const active=[],seen=new Set()
 for(const {manifest:m,files,enabled,digest,conflict} of packs){
  if(!enabled||conflict||m.format!==generatorFormat)continue
  validateManifest(m,files)
  if(typeof digest!=='string'||!packDigestPattern.test(digest))throw Error('扩展包缺少有效内容摘要')
  if(seen.has(m.id))throw Error('扩展包编号冲突，请核对来源')
  seen.add(m.id)
  for(const g of m.generators)active.push({...structuredClone(g),packId:m.id,packVersion:m.version,digest,
   ref:m.id+'/'+g.id+'@'+g.version})
 }
 return active
}
function resolveGenerator(ref,packs){
 if(typeof ref!=='string'||!generatorRefPattern.test(ref))throw Error('请使用 packId/generatorId@1 引用小区生成器')
 const found=listGenerators(packs).find(g=>g.ref===ref)
 if(!found)throw Error('找不到已启用的小区生成器，请核对包版本、编号和启用状态')
 return found
}
function packSummary(){
 return (installed??[]).filter(p=>p.enabled&&!p.conflict).map(p=>{
  const {manifest:{id,version,namespace},rulesLoaded}=p
  if(p.manifest.format===generatorFormat)return {id,version,digest:p.digest,generators:listGenerators([p]).map(g=>g.ref)}
  return namespace?{id,version,namespace,rulesLoaded}:{id,version,namespace}
 })
}
module.exports={format,generatorFormat,adapterOf,validateManifest,setPacks,packList,packSummary,checkRiverEntries,
 validateGeneratorDefaults,listGenerators,resolveGenerator,packVersionPattern,packDigestPattern,generatorRefPattern}
