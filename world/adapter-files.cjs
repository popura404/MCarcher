'use strict'

// Hosts select files at startup only. Never look in cwd, an opened project,
// a Minecraft installation or a directory supplied by an MCP request.
const fs=require('node:fs')
const path=require('node:path')
const LIMIT=512*1024, TOTAL=4*1024*1024
const maxFiles=128

function profile(data){
 if(!data||typeof data!=='object'||Array.isArray(data)||
    Object.keys(data).some(k=>!['versions','disabled'].includes(k)))throw Error('仅支持 versions 和 disabled')
 const {versions={},disabled=[]}=data
 const word=v=>typeof v==='string'&&/^[a-z0-9_][a-z0-9_.-]{0,63}$/.test(v)
 if(!Array.isArray(disabled)||!disabled.every(word)||!versions||typeof versions!=='object'||Array.isArray(versions)||
    !Object.entries(versions).every(([k,v])=>word(k)&&typeof v==='string'&&/^[\w.+-]{1,64}$/.test(v)))throw Error('版本或命名空间无效')
 return {versions,disabled}
}

function readAdapters(base,extra,validate,bundled=[],extraPacks,legacyEnabled=()=>true){
 const warnings=[],roots=[path.resolve(base,'../adapters')]
 if(extra){
  if(!path.isAbsolute(extra))warnings.push('MCARCHER_ADAPTER_DIR 需要绝对路径')
  else if(path.relative(roots[0],extra))roots.push(path.resolve(extra))
 }
 let total=0
 const profiles=[],adapters=[],candidates=[...bundled],versions=new Map(),disabled=new Set()
 function at(file,error){
  warnings.push(path.basename(file)+' · '+error)
 }
 for(const [priority,dir] of roots.entries()){
  let files
  try{files=fs.readdirSync(dir,{withFileTypes:true})}
  catch(e){if(priority||e.code!=='ENOENT')at(dir,'无法读取旧版材料目录 '+e.code);continue}
  const config=files.find(f=>f.name==='profile.json')
  if(config)profiles.push({file:path.join(dir,config.name),f:config,priority})
  for(const f of files.filter(f=>f.name.endsWith('.adapter.json')).sort((a,b)=>a.name<b.name?-1:1)){
   if(adapters.length>=maxFiles){at(dir,'已超过 '+maxFiles+' 份旧版材料文件');break}
   adapters.push({file:path.join(dir,f.name),f,priority})
  }
 }
 for(const dir of [path.resolve(base,'../packs'),extraPacks]){
  if(!dir||!path.isAbsolute(dir))continue
  const file=path.join(dir,'profile.json')
  try{
   const f=fs.lstatSync(file,{throwIfNoEntry:false})
   if(f)profiles.push({file,f:{name:'profile.json',isFile:()=>f.isFile()}})
  }catch(e){at(file,e.code)}
 }
 // A full adapter directory must not prevent opt-outs in either profile.
 for(const {file,f,priority} of [...profiles,...adapters]){
  if(!f.isFile()){at(file,'只读取普通文件');continue}
  let data
  try{
   const size=fs.statSync(file).size
   if(size>LIMIT||size+total>TOTAL){at(file,'旧版材料文件超出读取上限');continue}
   total+=size
   data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file)))
  }catch{at(file,'无法读取 UTF-8 JSON');continue}
  try{
   if(f.name==='profile.json'){
    const selection=profile(data)
    for(const [k,v] of Object.entries(selection.versions))versions.set(k,v)
    for(const k of selection.disabled)disabled.add(k)
   }else{
    // Legacy files may have obsolete training metadata. Never interpret it.
    if(data?.format==='mcarcher-adapter-1'){delete data.lessons;delete data.roadLessons}
    candidates.push({file,priority,pack:validate(data)})
   }
  }catch(e){at(file,e.message)}
 }
 // A version-specific pack wins over the general rule. Within a tier
 // prefer the explicit directory, then lexicographic filename order.
 candidates.sort((a,b)=>Number(!!b.pack.versions)-Number(!!a.pack.versions)||b.priority-a.priority)
 const selected=new Map()
 for(const {file,pack} of candidates){
  const ns=pack.namespace
  if(disabled.has(ns)||pack.versions&&!pack.versions.includes(versions.get(ns)))continue
  if(!bundled.some(b=>b.pack===pack)&&!legacyEnabled(pack))continue
  if(selected.has(ns)){
   if(!!selected.get(ns).versions===!!pack.versions)at(file,'重复命名空间，已采用优先级较高的 '+ns)
   continue
  }
  if(selected.size>=maxFiles){at(file,'已超过 128 份模组规则');break}
  selected.set(ns,pack)
 }
 return {packs:[...selected.values()],warnings}
}
module.exports={readAdapters}
