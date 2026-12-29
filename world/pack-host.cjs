'use strict'
const {readPacks}=require('./pack-files.cjs')
const {readAdapters}=require('./adapter-files.cjs')
const {adapterOf,validateManifest,format,listGenerators}=require('./packs.cjs')

function legacyManifest(adapter){
 const key=adapter.namespace.replace(/[^a-z0-9]+/g,'-').slice(0,56).replace(/^-|-$/g,'')
 return {...adapter,format,id:'legacy-'+(key||'mod')}
}

function discover(base,validateAdapter,parse,home){
 const extra=process.env.MCARCHER_PACK_DIR
 const identities=new Map()
 const validate=(m,files)=>identities.set(m,validateManifest(m,files,validateAdapter,parse))
 const state=readPacks(base,extra,home||process.env.MCARCHER_PACK_HOME,validate)
 const {warnings,disabled}=state
 const seen=new Set(),packs=[],bundled=[],ids=new Set(),owners=new Map()
 for(const item of state.packs){
  const {manifest:m,origin,enabled}=item
  const names=identities.get(m)
  const conflict=names.find(name=>seen.has(name))
  if(conflict){
   warnings.push(m.id+' · 文档编号已被占用 '+conflict)
   if(origin==='local'&&(item.digest||item.conflict)){
    // Keep the uninstall action available, without indexing these documents.
    packs.push({...item,enabled:false,conflict:true,files:{}})
    ids.add(m.id)
   }
   continue
  }
  for(const name of names)seen.add(name)
  packs.push(item)
  ids.add(m.id)
  if(m.namespace){
   item.rulesLoaded=false
   if(enabled){
    const pack=adapterOf(m)
    owners.set(pack,item)
    bundled.push({file:m.id,priority:origin==='builtin'?0:2,pack})
   }
  }
 }
 const rules=readAdapters(base,process.env.MCARCHER_ADAPTER_DIR,validateAdapter,bundled,extra,adapter=>{
  const manifest=legacyManifest(adapter)
  if(!disabled.includes(manifest.id))return true
  if(!ids.has(manifest.id)){
   ids.add(manifest.id)
   packs.push({manifest,files:{},origin:'legacy',enabled:false,rulesLoaded:false})
  }
  return false
 })
 warnings.push(...rules.warnings)
 const adapters=[]
 for(const adapter of rules.packs){
  // Mark the actual winner before IPC clones the snapshot. Namespace, title
  // and even the complete rules can be identical across different sources.
  const owner=owners.get(adapter)
  if(owner)owner.rulesLoaded=true
  else{
   const manifest=legacyManifest(adapter)
   if(ids.has(manifest.id)){warnings.push(manifest.id+' · 旧扩展包编号冲突');continue}
   ids.add(manifest.id)
   packs.push({manifest,files:{},origin:'legacy',enabled:true,rulesLoaded:true})
  }
  adapters.push(adapter)
 }
 return {packs,adapters,warnings}
}

// Confirm against current storage without replacing trusted adapters,
// document grants or the process's reviewed list of available generators.
function assertCurrentGenerator(pin,validateAdapter,parse,home){
 const {packs}=discover(__dirname,validateAdapter,parse,home)
 const current=listGenerators(packs).find(g=>g.ref===pin.ref)
 if(!current||current.packVersion!==pin.version||current.digest!==pin.digest)
  throw Error('小区生成器已变更、停用或移除，请重启独立服务后重新试算')
}
module.exports={discover,legacyManifest,assertCurrentGenerator}
