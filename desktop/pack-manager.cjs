'use strict'
const fs=require('node:fs/promises')
const {randomUUID}=require('node:crypto')
const {installPack,readPack,removePack,setPackEnabled,manifestZip}=require('../world/pack-files.cjs')
const {validateManifest,checkRiverEntries}=require('../world/packs.cjs')
const {validateAdapter,refreshPacks}=require('../world/adapters.cjs')
const {legacyManifest}=require('../world/pack-host.cjs')
const {parseSkill,validateRiverSegment}=require('../dist/pack-parser.cjs')
const {readSkill,loadSkills}=require('../mcp/skill-files.cjs')

function packManager(profile,changed){
 const home=process.env.MCARCHER_PACK_HOME||profile
 const validate=(m,files)=>{
  const names=validateManifest(m,files,validateAdapter,parseSkill)
  for(const e of m.riverPresets??[])validateRiverSegment(e.segment,undefined,true)
  return names
 }
 function exportRivers(entries){
  checkRiverEntries(entries)
  const manifest={format:'mcarcher-pack-1',id:'river-'+randomUUID(),version:'1.0.0',
   title:entries.length===1?'河道 · '+entries[0].name:'我的河道预设',riverPresets:entries}
  validate(manifest,{})
  return manifestZip(manifest)
 }
 const snapshot=()=>refreshPacks(parseSkill,home)
 let state=snapshot(),pending,tail=Promise.resolve()
 async function prepare(file){
  pending=undefined
  if(!file)return null
  let data
  if(/\.adapter\.json$/i.test(file)){
   const stat=await fs.lstat(file)
   if(!stat.isFile()||stat.nlink!==1||stat.size>512*1024)throw Error('请选择普通适配文件，最大 512 KiB')
   const rule=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(file)))
   delete rule.lessons;delete rule.roadLessons
   data={manifest:legacyManifest(validateAdapter(rule)),files:{}}
  }else if(/\.(md|skill)$/i.test(file))return readSkill(file)
  else try{data=await readPack(file,validate)}
  catch(e){if(e.code==='PACK_ABSENT')return readSkill(file);throw e}
  const {manifest,files}=data
  const names=validate(manifest,files)
  const existing=new Set((await loadSkills(profile)).map(text=>parseSkill(text).name))
  for(const item of state.packs){
   if(item.manifest.id===manifest.id)throw Error('此扩展包已存在，请先卸载原包或使用其他编号')
   for(const text of Object.values(item.files))existing.add(parseSkill(text).name)
  }
  const duplicate=names.find(name=>existing.has(name))
  if(duplicate)throw Error('设计文档编号已被使用 '+duplicate)
  const token=randomUUID()
  pending={token,data}
  return {token,manifest,names}
 }
 async function change({action,id,enabled,token}){
  if(action==='install'){
   if(!pending||token!==pending.token)throw Error('请重新选择要安装的扩展包')
   const {data}=pending
   pending=undefined
   await installPack(home,data,validate)
  }else{
   const item=state.packs.find(p=>p.manifest.id===id)
   if(!item)throw Error('找不到扩展包，请重新打开管理面板')
   if(action==='remove'&&item.origin==='local')await removePack(home,id)
   else if(action==='toggle')await setPackEnabled(home,id,enabled)
   else throw Error('只能卸载本机安装的扩展包')
  }
  state=snapshot()
  await changed(state.adapters)
  return state
 }
 return {prepare,exportRivers,get:()=>state,change:args=>{
  const next=tail.then(()=>change(args))
  tail=next.catch(()=>{})
  return next
 }}
}
module.exports={packManager}
