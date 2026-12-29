'use strict'

// Plain data shared by the sandboxed renderer, the desktop host and MCP.
// File access lives in pack-host.cjs. Documents never supply code or paths.
const format='mcarcher-pack-1'
const slug=/^[a-z0-9]+(?:-[a-z0-9]+)*$/
const keys=['format','id','title','version','documents','riverPresets']
const fields=['namespace','versions','aliases','keywords','suggestions','naming','variants']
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
 if(!m||Object.getPrototypeOf(m)!==Object.prototype||m.format!==format||
    typeof m.id!=='string'||m.id.length>64||!slug.test(m.id)||/^(con|aux|nul|prn|com\d|lpt\d)$/.test(m.id))
  throw Error('扩展包格式或编号无效')
 if(typeof m.title!=='string'||m.title.trim()!==m.title||!m.title||m.title.length>100||
    /[<>\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(m.title))throw Error('扩展包名称无效')
 if(m.version!==undefined&&(typeof m.version!=='string'||!/^[-\w.+]{1,64}$/.test(m.version)))throw Error('扩展包版本无效')
 for(const key of Object.keys(m))if(!keys.includes(key)&&!(m.namespace&&fields.includes(key)))
  throw Error('扩展包字段无效 '+key.slice(0,64))
 if(m.namespace)validateAdapter(adapterOf(m))
 if(m.riverPresets!==undefined)checkRiverEntries(m.riverPresets)
 const docs=m.documents===undefined?[]:m.documents
 if(!Array.isArray(docs)||docs.length>64||(!docs.length&&!m.namespace&&!m.riverPresets)||new Set(docs).size!==docs.length||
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
function packSummary(){
 return (installed??[]).filter(p=>p.enabled).map(({manifest:{id,version,namespace},rulesLoaded})=>
  namespace?{id,version,namespace,rulesLoaded}:{id,version,namespace})
}
module.exports={format,adapterOf,validateManifest,setPacks,packList,packSummary,checkRiverEntries}
