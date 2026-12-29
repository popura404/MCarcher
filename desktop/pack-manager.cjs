'use strict'
const fs=require('node:fs/promises')
const {randomUUID}=require('node:crypto')
const {installPack,readPack,removePack,setPackEnabled,manifestZip}=require('../world/pack-files.cjs')
const {validateManifest,checkRiverEntries,resolveGenerator}=require('../world/packs.cjs')
const {validateAdapter,refreshPacks}=require('../world/adapters.cjs')
const {discover,legacyManifest,assertCurrentGenerator}=require('../world/pack-host.cjs')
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
 // A rejected operation must not change the live adapter/pack registry.
 const inspect=()=>discover(__dirname,validateAdapter,parseSkill,home)
 let state=snapshot(),pending,tail=Promise.resolve()
 // Only recheck an active pin already known to this window. No caller-
 // supplied location, storage data or refreshed registry crosses IPC.
 async function verifyGenerator(pin){
  if(!pin||typeof pin!=='object'||Array.isArray(pin)||Object.keys(pin).length!==3||
    !['ref','version','digest'].every(k=>Object.hasOwn(pin,k)&&typeof pin[k]==='string'))
   throw Error('小区生成器须提供完整引用、版本和摘要')
  await tail
  try{
   const source=resolveGenerator(pin.ref,state.packs)
   if(source.packVersion!==pin.version||source.digest!==pin.digest)throw Error()
   assertCurrentGenerator(pin,validateAdapter,parseSkill,home)
   return true
  }catch{
   throw Error('小区生成器已变更、停用或无法核对，请重启编辑器后重新试算')
  }
 }
 async function available({manifest,files},confirm=false){
  const names=validate(manifest,files)
  const existing=new Set((await loadSkills(profile)).map(text=>parseSkill(text).name))
  for(const item of (confirm?inspect():state).packs){
   if(item.manifest.id===manifest.id)throw Error(confirm?'此扩展包编号已被占用，请刷新后核对来源':'此扩展包已存在，请先卸载原包或使用其他编号')
   for(const text of Object.values(item.files))existing.add(parseSkill(text).name)
  }
  const duplicate=names.find(name=>existing.has(name))
  if(duplicate)throw Error('设计文档编号已被使用 '+duplicate)
  return names
 }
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
  const {manifest,digest}=data
  const names=await available(data)
  const token=randomUUID()
  pending={token,data}
  return {token,manifest:structuredClone(manifest),names,...(digest?{digest}:{})}
 }
 async function change({action,id,enabled,token}){
  if(action==='install'){
   if(!pending||token!==pending.token)throw Error('请重新选择要安装的扩展包')
   const {data}=pending
   pending=undefined
   await available(data,true)
   await installPack(home,data,validate)
  }else{
   const item=state.packs.find(p=>p.manifest.id===id)
   if(!item)throw Error('找不到扩展包，请重新打开管理面板')
   if(action==='remove'&&item.origin==='local')await removePack(home,id,item)
   else if(action==='toggle'){
    const fresh=inspect().packs.find(p=>p.manifest.id===id)
    if(!fresh||item.conflict||fresh.conflict||fresh.digest!==item.digest||fresh.origin!==item.origin)
     throw Error('扩展包来源冲突或内容已变化，请先核对后刷新')
    await setPackEnabled(home,id,enabled,item)
   }
   else throw Error('只能卸载本机安装的扩展包')
  }
  state=snapshot()
  await changed(state.adapters)
  return state
 }
 return {prepare,exportRivers,verifyGenerator,get:()=>state,change:args=>{
  const next=tail.then(()=>change(args))
  tail=next.catch(()=>{})
  return next
 }}
}
module.exports={packManager}
