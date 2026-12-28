import {closeSync,constants,fstatSync,lstatSync,openSync,readSync,realpathSync} from 'node:fs'
import {isAbsolute,join,relative} from 'node:path'
import {parseSkill,type SkillDoc} from '../src/skills'
import {listSkills,readSkill} from '../src/skill-access'
import {builtInPacks,defaultSkillSources,skillSources} from '../src/skill-sources'
import {packList} from '../world/packs.cjs'

const perFile=128*1024,totalBytes=4*1024*1024
const validName=/^[a-z0-9]+(?:-[a-z0-9]+)*$/
const device=/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/

// Only a server-supplied allowlist can open a custom file. No directory
// traversal, sibling references, executable hooks or automatic mod detection.
function localSource(root:string,name:string,budget:number){
 const invalid=()=>Error('无法读取已启用的 skills/'+name+'/SKILL.md，请检查文件、大小和链接')
 try{
  const base=realpathSync.native(root)
  const shelf=join(base,'skills'),folder=join(shelf,name)
  for(const dir of [shelf,folder]){
   const st=lstatSync(dir)
   if(!st.isDirectory()||st.isSymbolicLink())throw invalid()
  }
  const file=join(folder,'SKILL.md'),before=lstatSync(file,{bigint:true})
  if(!before.isFile()||before.nlink!==1n||before.size>Math.min(perFile,budget)||
     relative(file,realpathSync.native(file))!=='')throw invalid()
  const fd=openSync(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0))
  try{
   const stat=fstatSync(fd,{bigint:true})
   if(!stat.isFile()||stat.nlink!==1n||stat.dev!==before.dev||stat.ino!==before.ino||
      stat.size!==before.size||relative(file,realpathSync.native(file))!=='')throw invalid()
   const bytes=Buffer.alloc(Number(stat.size))
   let done=0
   while(done<bytes.length){
    const n=readSync(fd,bytes,done,bytes.length-done,null)
    if(!n)throw invalid()
    done+=n
   }
   return {text:new TextDecoder('utf-8',{fatal:true}).decode(bytes),size:bytes.length}
  }finally{closeSync(fd)}
 }catch{throw invalid()}
}

type Source={packId:string,text:string,trusted:boolean,active:boolean}
const canonical=(text:string)=>text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
function packSources(documentNames?:ReadonlyMap<string,string>){
 const entries=new Map<string,Source>()
 // Hostless test and tooling bundles only have the original embedded data.
 // An empty host snapshot must stay empty, including disabled built-ins.
 const packs=packList()
 if(!packs){
  for(const {manifest,files} of builtInPacks)for(const [file,text] of Object.entries(files)){
   entries.set(file.slice(0,-3),{packId:manifest.id,text,trusted:true,active:true})
  }
  return entries
 }
 for(const {manifest,files,origin,enabled} of packs){
  const packId=manifest.id
  const original=origin==='builtin'?builtInPacks.find(p=>p.manifest.id===packId):undefined
  for(const file of manifest.documents??[]){
   const text=files[file],name=documentNames?.get(text)??parseSkill(text).name
   const expected=skillSources.get(name)
   const reserved=expected!==undefined
   const owned=reserved&&original?.files[file]===expected
   const trusted=owned&&canonical(text)===canonical(expected)
   entries.set(name,{packId,text,trusted,active:enabled&&(!reserved||owned)})
  }
 }
 return entries
}

// One --skills name cannot authorize two different custom sources. Never
// follow workspace links to resolve the conflict or fall back to either text.
function ambiguous(root:string,name:string){
 try{
  const shelf=join(root,'skills')
  const info=lstatSync(shelf,{throwIfNoEntry:false})
  return !!info&&(!info.isDirectory()||!!lstatSync(join(shelf,name),{throwIfNoEntry:false}))
 }catch{return true}
}

/** A session uses one immutable selection. A new process reloads local edits. */
export function createSkills(root:string,enabled?:string[],documentNames?:ReadonlyMap<string,string>){
 if(!isAbsolute(root)||/^[\\/]{2}/.test(root))throw Error('技能工作区需要本机绝对路径')
 if(enabled!==undefined&&(!Array.isArray(enabled)||enabled.some(n=>
  typeof n!=='string'||n.length>64||!validName.test(n)||device.test(n))))throw Error('无效的技能名称')
 const sources=packSources(documentNames)
 const names=new Set(enabled??[...defaultSkillSources.keys()].filter(name=>{
  const entry=sources.get(name)
  return entry?.trusted&&entry.active
 }))
 if([...names].filter(n=>!skillSources.has(n)).length>64)throw Error('最多启用 64 份自定义技能')
 const loaded=new Map<string,SkillDoc>()
 let remaining=totalBytes
 function get(name:string){
  if(!names.has(name))throw Error('技能未启用或不存在')
  const cached=loaded.get(name)
  if(cached)return cached
  const source=sources.get(name)
  if(source?.active===false||!source&&skillSources.has(name))throw Error('扩展包未启用或文档不存在')
  if(source&&!source.trusted&&ambiguous(root,name))throw Error('扩展包文档与工作区资料同名，请先消除冲突')
  const data=source?{text:source.text,size:source.trusted?0:Buffer.byteLength(source.text)}:localSource(root,name,remaining)
  if(data.size>remaining)throw Error('自定义设计资料总量超出 4 MiB')
  const doc=parseSkill(data.text)
  if(doc.name!==name)throw Error('技能目录名必须与 name 一致')
  remaining-=data.size
  loaded.set(name,doc)
  return doc
 }
 function list(a:Record<string,any>={}){
  const docs:SkillDoc[]=[],unavailable:string[]=[]
  for(const name of names){
   try{docs.push(get(name))}catch{unavailable.push(name)}
  }
  const page=listSkills(docs,d=>sources.get(d.name)?.trusted===true,a)
  const skills=page.skills.map(({exercise,...row})=>{
   const source=sources.get(row.name)
   return source?{...row,packId:source.packId}:row
  })
  return {...page,skills,...(unavailable.length?{unavailable}:{})}
 }
 function read(a:Record<string,any>){
  const part=a.part??'guide'
  if(!['guide','outline','template','full'].includes(part))throw Error('未知技能内容类型')
  if(a.variant!==undefined&&part!=='template')throw Error('仅 part=template 可指定 variant')
  const doc=get(a.name)
  if(part==='template'&&!doc.example)throw Error('该技能只有设计规范，没有模板')
  const {exercise,...page}=readSkill(doc,{...a,part})
  const source=sources.get(doc.name)
  return {...page,part,...(source?{packId:source.packId}:{})}
 }
 return {get,list,read}
}
