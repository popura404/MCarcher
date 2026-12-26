'use strict'
const {parentPort} = require('node:worker_threads')
const {openWorld} = require('../world/index.cjs')
let current,serial=0
let models
let pendingResources=[]
const signatures=new Set()
function addSource(file){
 if(!signatures.has(file)){pendingResources.push(file);signatures.add(file)}
}
async function handle(op,input) {
 if(op==='sources'){
   models=undefined;signatures.clear();pendingResources=[]
   for(const file of input)addSource(file)
   return
 }
 if(op==='model'){
   const {ModelRepository}=require('../world/models.cjs')
   models??=new ModelRepository()
   const errors=[]
   while(pendingResources.length){
    const item=pendingResources.shift()
    try{await models.add(item)}catch(e){errors.push(e.message)}
   }
   const result=await models.get(input)
   if(errors.length)result.warnings.push(...errors)
   return result
 }
 if (op==='createFlat')return require('../world/new-world.cjs').createFlatWorld(input)
 if (op==='height')return require('../world/height.cjs').readHeight(input)
 if (op==='scan'){
  const data=await require('../world/mods.cjs').scanMods(input)
  addSource(input)
  return {...data,source:input}
 }
 if (op==='open') {
   const next=await openWorld(input.path,input.dimension||'minecraft:overworld',{cacheMiB:128,concurrency:5,regionLimit:48})
   const match=input.expected
   if(match&&(next.info.dataVersion!==match.dataVersion||next.info.dimension!==match.dimension||next.info.name!==match.name)){
    await next.close()
    throw Error('世界名称、维度或版本与工程不匹配。请确认选择原存档或同名备份。')
   }
   const old=current; current=next;serial++
   if(old)await old.close().catch(()=>{})
   return {...next.info, serial, regions:next.regions(),path:input.path}
 }
 if(op==='close'){serial++;const old=current;current=null;await old?.close();return}
 if(!current||serial!==input.serial)throw Error('当前存档已切换')
 const w=current
 if(op==='refresh'){await w.invalidate();return w.regions()}
 if(op==='stats')return w.stats()
 if(op==='masks')return Promise.all(input.coords.map(([x,z])=>w.regionMask(x,z).catch(()=>null)))
 if(op==='chunks'){
   if(input.coords.length>96) throw Error('读取批次过大')
   const data=[]
   for(let i=0;i<input.coords.length;i+=6){
    if(serial!==input.serial)throw Error('已取消上一个世界的加载')
    data.push(...await Promise.all(input.coords.slice(i,i+6).map(([x,z])=>w.getChunk(x,z,input.detail).catch(e=>({cx:x,cz:z,error:e.message})))))
   }
   return data
 }
 throw Error('未知操作')
}
async function reply({id,op,input}){
 try {
  const data=await handle(op,input)
  const buffers=new Set()
  if(op==='chunks')for(const c of data)if(c&&!c.error){
   for(const a of [c.heights,c.colors,c.top,...(c.sections||[]).map(s=>s.blocks)])if(a?.buffer instanceof ArrayBuffer)buffers.add(a.buffer)
  }
  parentPort.postMessage({id,data},Array.from(buffers))
 }catch(e){parentPort.postMessage({id,error:e.message})}
}
let resourceQueue=Promise.resolve()
parentPort.on('message',msg=>{
 // Preserve the order of JAR indexes, source changes and model lookups.
 // Multiple world reads remain concurrent under the world's read budget.
 if(['sources','model','scan'].includes(msg.op)){
  resourceQueue=resourceQueue.then(()=>reply(msg),()=>reply(msg))
 }else void reply(msg)
})
