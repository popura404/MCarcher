'use strict'

// Only host-selected directories participate in discovery. Nothing from a
// workspace, archive or manifest is executed, extracted or used as a path.
const fs=require('node:fs')
const path=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const {inflateRawSync}=require('node:zlib')
const {crc32}=require('./crc.cjs')
const {format,generatorFormat,validateManifest}=require('./packs.cjs')

const KiB=1024, MiB=1024*KiB
const MANIFEST=512*KiB, DOCUMENT=128*KiB, ZIP=16*MiB, TOTAL=16*MiB
const MAX_PACKS=128, MAX_DOCS=64
const STORE='mcarcher-packs.json'
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const validId=x=>typeof x==='string'&&x.length<=64&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x)
const device=/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i
const leaf=s=>typeof s==='string'&&s.length>0&&s.length<=128&&!/[\\/:*?"<>|\x00-\x1f\x7f]|[. ]$/u.test(s)&&!device.test(s)
function check(ok,message){
 if(!ok)throw Error(message)
}
function absent(){
 throw Object.assign(Error('所选目录或 ZIP 中没有 pack.json'),{code:'PACK_ABSENT'})
}
function local(file){
 check(typeof file==='string'&&path.isAbsolute(file)&&!/^[/\\]{2}/.test(file)&&
  !file.includes('\0')&&!file.slice(path.parse(file).root.length).includes(':'),'请使用本机绝对路径')
 return path.resolve(file)
}
function directory(dir){
 const s=fs.lstatSync(dir)
 check(s.isDirectory()&&!s.isSymbolicLink()&&!path.relative(dir,fs.realpathSync.native(dir)),'扩展包目录不能使用链接')
 return dir
}
function bytes(file,limit,budget){
 const st=fs.lstatSync(file,{bigint:true})
 check(st.isFile()&&st.nlink===1n&&!path.relative(file,fs.realpathSync.native(file)),'扩展包只读取普通文件，不读取链接')
 check(st.size<=limit,'扩展包文件超出大小限制')
 if(budget)check((budget.disk-=Number(st.size))>=0,'扩展包总读取量超限')
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
 try{
  const opened=fs.fstatSync(fd,{bigint:true})
  check(opened.isFile()&&opened.ino===st.ino&&opened.dev===st.dev&&opened.size===st.size,'读取过程中扩展包发生变化')
  const data=Buffer.alloc(Number(st.size))
  for(let p=0;p<data.length;){
   const n=fs.readSync(fd,data,p,data.length-p,p)
   check(n,'扩展包文件提前结束')
   p+=n
  }
  return data
 }finally{fs.closeSync(fd)}
}
function utf8(data){
 try{return new TextDecoder('utf-8',{fatal:true}).decode(data)}
 catch{throw Error('扩展包内容需要使用 UTF-8 编码')}
}
function json(data){
 const text=utf8(data)
 try{return JSON.parse(text)}
 catch{throw Error('扩展包 JSON 格式错误')}
}

// One ZIP root or one wrapper folder. All names are checked, including
// unreferenced entries. Inflate only declared files under per-entry caps.
function zipReader(data){
 const zip=ok=>check(ok,'扩展包 ZIP 目录或内容无效')
 let end=data.length-22
 while(end>=Math.max(0,data.length-65557)){
  if(data.readUInt32LE(end)===0x06054b50&&end+22+data.readUInt16LE(end+20)===data.length)break
  end--
 }
 zip(end>=Math.max(0,data.length-65557))
 const count=data.readUInt16LE(end+10),at=data.readUInt32LE(end+16)
 zip(count<=1024&&data.readUInt32LE(end+4)===0&&data.readUInt16LE(end+8)===count&&
  at+data.readUInt32LE(end+12)===end)
 const entries=new Map()
 let root,p=at
 for(let i=0;i<count;i++){
  zip(p+46<=end&&data.readUInt32LE(p)===0x02014b50)
  const nameEnd=p+46+data.readUInt16LE(p+28)
  const next=nameEnd+data.readUInt16LE(p+30)+data.readUInt16LE(p+32)
  zip(next<=end&&nameEnd-p<=1070&&data.readUInt16LE(p+34)===0)
  const rawName=data.subarray(p+46,nameEnd),name=utf8(rawName).replaceAll('\\','/')
  const parts=name.split('/'),folder=name.endsWith('/')
  if(folder)parts.pop()
  const attrs=data.readUInt32LE(p+38),type=attrs>>>28
  zip(parts.length>0&&parts.every(leaf)&&(!type||type===(folder?4:8))&&(folder||!(attrs&16)))
  const key=parts.join('/').toLowerCase()
  zip(!entries.has(key))
  entries.set(key,{p,rawName,folder})
  if(!folder&&parts.at(-1).toLowerCase()==='pack.json'){
   check(root===undefined&&parts.length<=2,'ZIP 需要在根目录或单个外层目录内提供唯一的 pack.json')
   root=parts.length===1?'':parts[0].toLowerCase()+'/'
  }
  p=next
 }
 zip(p===end)
 if(root===undefined)absent()
 const read=(name,max)=>{
  const entry=entries.get(root+name.toLowerCase())
  check(entry&&!entry.folder,'ZIP 缺少扩展包文件 '+name)
  const {p,rawName}=entry
  const flags=data.readUInt16LE(p+8),method=data.readUInt16LE(p+10),hash=data.readUInt32LE(p+16)
  const packed=data.readUInt32LE(p+20),size=data.readUInt32LE(p+24),offset=data.readUInt32LE(p+42)
  zip(size<=max&&packed<=max+64*KiB&&(method===0||method===8)&&!(flags&~0x080e)&&offset+30<=at)
  const start=offset+30,body=start+rawName.length+data.readUInt16LE(offset+28)
  zip(data.readUInt32LE(offset)===0x04034b50&&data.readUInt16LE(offset+6)===flags&&
   data.readUInt16LE(offset+8)===method&&data.readUInt16LE(offset+26)===rawName.length&&
   body+packed<=at&&data.subarray(start,start+rawName.length).equals(rawName))
  if(!(flags&8))zip(data.readUInt32LE(offset+14)===hash&&data.readUInt32LE(offset+18)===packed&&
   data.readUInt32LE(offset+22)===size)
  const compressed=data.subarray(body,body+packed)
  const content=method===0?compressed:inflateRawSync(compressed,{maxOutputLength:Math.max(size,1)})
  zip(content.length===size&&crc32(content)===hash)
  return content
 }
 read.declared=names=>{
  const allowed=new Set(['pack.json',...names].map(s=>root+s.toLowerCase()))
  for(const [key,e] of entries)
   check(e.folder?key+'/'===root:allowed.has(key),'参数包 ZIP 只能包含清单和声明的同级文档')
 }
 return read
}

function documents(manifest){
 check(object(manifest)&&validId(manifest.id)&&(manifest.format===generatorFormat||
  manifest.format===format&&!Object.hasOwn(manifest,'generators')),'扩展包标识或格式无效')
 const names=manifest.documents===undefined?[]:manifest.documents
 check(Array.isArray(names)&&names.length<=MAX_DOCS&&names.every(n=>leaf(n)&&/^.+\.md$/i.test(n))&&
  new Set(names.map(n=>n.toLowerCase())).size===names.length,'文档需要互不重复的同级 Markdown 文件名')
 return names
}
function inspect(pack,validate,budget){
 check(object(pack)&&Object.keys(pack).every(k=>k==='manifest'||k==='files'),'扩展包结构无效')
 const {manifest,files}=pack,names=documents(manifest)
 const size=Buffer.byteLength(JSON.stringify(manifest))
 check(size<=MANIFEST&&object(files)&&Object.keys(files).length===names.length,'扩展包清单超限或与文档不一致')
 let total=size
 for(const name of names){
  const value=files[name]
  check(Object.hasOwn(files,name)&&typeof value==='string'&&!/[\x00\ud800-\udfff]/u.test(value),'扩展包文档无效')
  const length=Buffer.byteLength(value)
  check(length<=DOCUMENT,'单份扩展包文档不得超过 128 KiB')
  total+=length
 }
 if(budget)check((budget.left-=total)>=0,'扩展包总读取量超限')
 // The storage and source readers also run without a document parser.
 // Never let such a call bypass the v2 generator allowlist.
 if(manifest.format===generatorFormat)validateManifest(manifest,files)
 if(validate)validate(manifest,files)
 return pack
}
// Hash the validated, portable snapshot, not ZIP metadata, key order,
// local paths or the installation state. Store no host-supplied digest.
function digestOf({manifest,files}){
 const canonical=JSON.stringify([manifest,files],(_,v)=>object(v)?
  Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)
 return createHash('sha256').update(canonical).digest('hex')
}
function load(source,validate,budget){
 const selected=local(source),st=fs.lstatSync(selected)
 let get
 if(st.isFile()&&/\.zip$/i.test(selected))get=zipReader(bytes(selected,ZIP,budget))
 else{
  const folder=st.isDirectory()
  check(folder||st.isFile()&&path.basename(selected)==='pack.json','请选择扩展包文件夹、pack.json 或 ZIP 文件')
  const dir=directory(folder?selected:path.dirname(selected))
  get=(name,limit)=>{
   const file=path.join(dir,name)
   if(name==='pack.json'&&!fs.lstatSync(file,{throwIfNoEntry:false}))absent()
   return bytes(file,limit,budget)
  }
  get.declared=names=>{
   const allowed=new Set(['pack.json',...names].map(s=>s.toLowerCase()))
   const entries=fs.opendirSync(dir)
   try{
    for(let e;e=entries.readSync();)
     check(e.isFile()&&allowed.delete(e.name.toLowerCase()),'参数包目录只能包含清单和声明的同级文档')
   }finally{entries.closeSync()}
  }
 }
 const manifest=json(get('pack.json',MANIFEST))
 const names=documents(manifest)
 if(manifest.format===generatorFormat)get.declared(names)
 const files=Object.fromEntries(names.map(name=>[name,utf8(get(name,DOCUMENT))]))
 return inspect({manifest,files},validate,budget)
}
async function readPack(source,validate){
 const pack=load(source,validate)
 return pack.manifest.format===generatorFormat?{...pack,digest:digestOf(pack)}:pack
}

// One private snapshot. This deliberately stores no original locations.
// Removing a pack only changes this record, never the source or a directory.
function state(dir){
 const file=path.join(dir,STORE)
 if(!fs.lstatSync(file,{throwIfNoEntry:false}))return {format:'mcarcher-packs-1',installed:[],disabled:[]}
 const data=json(bytes(file,2*TOTAL))
 check(object(data)&&data.format==='mcarcher-packs-1'&&
  Object.keys(data).every(k=>['format','installed','disabled','previous'].includes(k))&&
  Array.isArray(data.installed)&&data.installed.length<=MAX_PACKS&&
  Array.isArray(data.disabled)&&data.disabled.length<=4096&&data.disabled.every(validId),'本机扩展包配置无效')
 const ids=new Set(),budget={left:TOTAL}
 for(const pack of data.installed){
  const {manifest:{id}}=inspect(pack,null,budget)
  check(!ids.has(id),'本机扩展包标识重复')
  ids.add(id)
 }
 if(data.previous!==undefined){
  check(Array.isArray(data.previous)&&data.previous.length<=ids.size,'本机扩展包历史无效')
  for(const pack of data.previous){
   const {manifest:{id,format}}=inspect(pack,null,budget)
   check(ids.delete(id)&&format===generatorFormat&&
    data.installed.some(p=>p.manifest.id===id&&p.manifest.format===format),'历史版本与本机建筑包不匹配')
  }
 }
 return data
}

function readPacks(base,extra,userDir,validate){
 const packs=[],warnings=[],ids=new Set(),budget={disk:2*TOTAL,left:TOTAL}
 const builtin=path.resolve(base,'../packs')
 let settings={disabled:[],installed:[]},unreadable=false
 function warn(name,e){
  warnings.push(path.basename(name)+' · '+(e.code&&e.code!=='PACK_ABSENT'?e.code:e.message))
 }
 if(userDir)try{
  const dir=local(userDir)
  if(fs.lstatSync(dir,{throwIfNoEntry:false}))settings=state(directory(dir))
 }catch(e){unreadable=true;warn(STORE,e)}
 const disabled=new Set(settings.disabled)
 function add({manifest,files},origin){
  const id=manifest.id
  const item={manifest,files,origin,enabled:!disabled.has(id)}
  if(manifest.format===generatorFormat){
   item.digest=digestOf(item)
   const prior=origin==='local'&&settings.previous?.find(p=>p.manifest.id===id)
   if(prior)item.previous={version:prior.manifest.version,digest:digestOf(prior)}
   if(unreadable){item.enabled=false;item.conflict=true}
  }
  if(ids.has(id)){
   const i=packs.findIndex(p=>p.manifest.id===id),prior=packs[i]
   if(prior.conflict||prior.digest||item.digest){
    // A generator must never be chosen by directory ordering. Retain
    // the installed copy in the manager so it can still be removed.
    packs[i]={...(origin==='local'?item:prior),conflict:true,enabled:false}
    throw Error('扩展包编号冲突，已停用同名来源 '+id)
   }
  }
  check(!ids.has(id),'重复的扩展包标识 '+id)
  check(ids.size<MAX_PACKS,'最多读取 128 份扩展包')
  ids.add(id)
  packs.push(item)
 }
 function scan(root,origin){
  try{
   const dir=directory(local(root))
   if(origin==='external'&&!path.relative(dir,builtin))return
   if(origin==='external'&&fs.lstatSync(path.join(dir,'pack.json'),{throwIfNoEntry:false})){
    add(load(dir,validate,budget),origin)
    return
   }
   const entries=fs.readdirSync(dir,{withFileTypes:true}).filter(e=>e.isDirectory()||e.isSymbolicLink()||/\.zip$/i.test(e.name))
   entries.sort((a,b)=>a.name<b.name?-1:1)
   if(entries.length>MAX_PACKS)warnings.push('扩展包目录超过 128 项，请精简后重试')
   for(const entry of entries.slice(0,MAX_PACKS)){
    try{
     check(!entry.isSymbolicLink(),'扩展包不能使用链接')
     add(load(path.join(dir,entry.name),validate,budget),origin)
    }catch(e){warn(entry.name,e)}
   }
  }catch(e){warn(String(root),e)}
 }
 scan(builtin,'builtin')
 if(extra)scan(extra,'external')
 for(const pack of settings.installed){
  try{add(inspect(pack,validate,budget),'local')}
  catch(e){
   // A local copy that now exceeds budget or fails document validation
   // must not let a previously scanned generator take its place.
   const prior=packs.find(p=>p.manifest.id===pack.manifest.id)
   if(prior&&(prior.digest||pack.manifest.format===generatorFormat)){
    prior.enabled=false
    prior.conflict=true
   }
   warn(pack.manifest.id,e)
  }
 }
 return {packs,warnings,disabled:[...disabled]}
}

function update(userDir,apply){
 const dir=local(userDir)
 if(!fs.lstatSync(dir,{throwIfNoEntry:false})){
  directory(path.dirname(dir))
  fs.mkdirSync(dir,{mode:0o700})
 }
 directory(dir)
 const file=path.join(dir,STORE),lock=file+'.lock'
 const claim=fs.openSync(lock,'wx',0o600)
 try{
  const before=fs.lstatSync(file,{bigint:true,throwIfNoEntry:false})
  const current=state(dir)
  apply(current)
  const encoded=Buffer.from(JSON.stringify(current))
  check(encoded.length<=2*TOTAL,'本机扩展包配置过大')
  const tmp=file+'.'+randomUUID()+'.tmp'
  const fd=fs.openSync(tmp,'wx',0o600)
  try{
   try{fs.writeFileSync(fd,encoded);fs.fsyncSync(fd)}
   finally{fs.closeSync(fd)}
   if(!before){
    // A simultaneous first install must not replace an existing file.
    fs.copyFileSync(tmp,file,fs.constants.COPYFILE_EXCL)
   }else{
    const now=fs.lstatSync(file,{bigint:true})
    check(now.isFile()&&now.nlink===1n&&now.ino===before.ino&&now.dev===before.dev&&
     now.ctimeNs===before.ctimeNs&&now.mtimeNs===before.mtimeNs&&now.size===before.size,'扩展包配置已被更改，请刷新')
    fs.renameSync(tmp,file)
   }
  }finally{
   if(fs.lstatSync(tmp,{throwIfNoEntry:false}))fs.unlinkSync(tmp)
  }
 }finally{
  fs.closeSync(claim)
  fs.unlinkSync(lock)
 }
}
async function installPack(userDir,{manifest,files,digest},validate){
 const pack=inspect(structuredClone({manifest,files}),validate)
 if(digest!==undefined)check(manifest.format===generatorFormat&&digestOf(pack)===digest,'扩展包内容与预览不一致')
 update(userDir,data=>{
  check(!data.installed.some(p=>p.manifest.id===pack.manifest.id),'扩展包已安装，请先卸载原包')
  check(data.installed.length<MAX_PACKS,'最多安装 128 份扩展包')
  data.installed.push(pack)
  if(manifest.format===generatorFormat)data.disabled=data.disabled.filter(id=>id!==manifest.id)
  const budget={left:TOTAL}
  for(const p of [...data.installed,...data.previous??[]])inspect(p,null,budget)
 })
}
function unchanged(data,id,expected){
 if(!expected)return
 const pack=data.installed.find(p=>p.manifest.id===id)
 check(expected.origin==='local'?!!pack&&pack.manifest.format===expected.manifest.format&&
  (pack.manifest.format!==generatorFormat||digestOf(pack)===expected.digest):!pack,'扩展包内容已变化，请刷新后重试')
}
// The active and rollback versions share one atomic store and one budget.
// Never add the rollback copy to the registry or expose its documents.
function previousPack(userDir,expected,validate){
 const data=state(directory(local(userDir))),id=expected.manifest.id
 unchanged(data,id,expected)
 const prior=data.previous?.find(p=>p.manifest.id===id)
 check(prior&&digestOf(prior)===expected.previous?.digest,'历史版本已变化，请刷新')
 return {...inspect(prior,validate),digest:expected.previous.digest}
}
async function replacePack(userDir,{manifest,files,digest},expected,validate,rollback=false){
 const pack=inspect(structuredClone({manifest,files}),validate)
 const {id}=manifest
 check(expected?.origin==='local'&&!expected.conflict&&expected.manifest.id===id&&
  manifest.format===generatorFormat&&expected.manifest.format===generatorFormat&&
  digestOf(pack)===digest&&expected.digest!==digest,'只可更换同编号、不同内容的本机建筑包')
 update(userDir,data=>{
  unchanged(data,id,expected)
  const i=data.installed.findIndex(p=>p.manifest.id===id)
  const previous=data.previous??[]
  const prior=previous.find(p=>p.manifest.id===id)
  check((prior&&digestOf(prior))===expected.previous?.digest,'历史版本已变化，请刷新')
  if(rollback)check(prior&&digestOf(prior)===digest,'历史版本与预览不一致')
  data.previous=[...previous.filter(p=>p!==prior),data.installed[i]]
  data.installed[i]=pack
  const budget={left:TOTAL}
  for(const p of [...data.installed,...data.previous])inspect(p,null,budget)
 })
}
async function setPackEnabled(userDir,id,enabled,expected){
 check(validId(id)&&typeof enabled==='boolean','扩展包标识或状态无效')
 update(userDir,data=>{
  unchanged(data,id,expected)
  const ids=new Set(data.disabled)
  if(enabled)ids.delete(id)
  else ids.add(id)
  check(ids.size<=4096,'停用的扩展包数量过多')
  data.disabled=[...ids]
 })
}
async function removePack(userDir,id,expected){
 check(validId(id),'扩展包标识无效')
 update(userDir,data=>{
  unchanged(data,id,expected)
  const i=data.installed.findIndex(p=>p.manifest.id===id)
  check(i!==-1,'只能卸载已由应用安装的扩展包')
  const [removed]=data.installed.splice(i,1)
  if(data.previous){
   data.previous=data.previous.filter(p=>p.manifest.id!==id)
   if(!data.previous.length)delete data.previous
  }
  data.disabled=data.disabled.filter(name=>name!==id)
  // An earlier copy from an extra directory must remain inactive after
  // uninstall. Only explicit enable or a new approved install clears this.
  if(removed.manifest.format===generatorFormat||expected?.conflict){
   check(data.disabled.length<4096,'停用的扩展包数量过多')
   data.disabled.push(id)
  }
 })
}

// Single stored entry for data-only packs. Never derive a path from the preset title.
function manifestZip(manifest){
 const data=Buffer.from(JSON.stringify(manifest))
 check(data.length<=MANIFEST,'扩展包清单不能超过 512 KiB，请减少预设或材料种类')
 const name=Buffer.from('pack.json')
 const local=Buffer.alloc(30),dir=Buffer.alloc(46),end=Buffer.alloc(22)
 local.writeUInt32LE(0x04034b50)
 local.writeUInt16LE(20,4)
 local.writeUInt16LE(33,12) // 1980-01-01
 local.writeUInt32LE(crc32(data),14)
 local.writeUInt32LE(data.length,18)
 local.writeUInt32LE(data.length,22)
 local.writeUInt16LE(name.length,26)
 dir.writeUInt32LE(0x02014b50)
 dir.writeUInt16LE(20,4)
 local.copy(dir,6,4,30)
 end.writeUInt32LE(0x06054b50)
 end.writeUInt16LE(1,8)
 end.writeUInt16LE(1,10)
 end.writeUInt32LE(dir.length+name.length,12)
 end.writeUInt32LE(local.length+name.length+data.length,16)
 return Buffer.concat([local,name,data,dir,name,end])
}

module.exports={readPacks,readPack,installPack,previousPack,replacePack,setPackEnabled,removePack,manifestZip}
