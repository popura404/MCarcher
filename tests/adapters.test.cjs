'use strict'
require('./isolate-profile.cjs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {Worker}=require('node:worker_threads')
const {once}=require('node:events')
const {archive,temporary}=require('../world/test/fixtures.cjs')
const {validateAdapter,adapterList,installAdapters,previewHint,variantDefaults}=require('../world/adapters.cjs')
const {readAdapters}=require('../world/adapter-files.cjs')
const sample=require('../world/packs.cjs').adapterOf(require('../docs/examples/civic/pack.json'))

async function setup(t){
 const {dir,cleanup}=await temporary()
 t.after(cleanup)
 const folder=path.join(dir,'adapters'),extra=path.join(dir,'外部适配'),root=path.join(dir,'project')
 for(const p of [folder,extra,root])await fs.mkdir(p)
 const write=(file,data,p=folder)=>fs.writeFile(path.join(p,file),typeof data==='string'?data:JSON.stringify(data))
 const read=()=>readAdapters(path.join(dir,'dist'),extra,validateAdapter)
 return {root,extra,read,write}
}
test('adapter files load by namespace, profile and priority, without evaluating local scripts',async t=>{
 const {read,write,extra}=await setup(t)
 assert.deepEqual(read(),{packs:[],warnings:[]})
 await write('example.adapter.json',sample)
 await write('override.adapter.json',{...sample,title:'自选名称'},extra)
 await write('ignore.cjs','throw Error("should never execute")',extra)
 await write('readme.json',sample)
 await write('broken.adapter.json','[}',extra)
 await write('other.adapter.json',{...sample,title:'选定的版本',versions:['1.2.3']})
 const a=read()
 assert.equal(a.packs.length,1)
 assert.equal(a.packs[0].title,'自选名称')
 assert.equal(a.warnings.length,2)
 await write('profile.json',{versions:{civic:'1.2.3'}},extra)
 assert.equal(read().packs[0].title,'选定的版本')
 await write('profile.json',{versions:{civic:'1.2.4'}},extra)
 assert.equal(read().packs[0].title,'自选名称')
 await write('profile.json',{disabled:['civic']},extra)
 assert.deepEqual(read().packs,[])
})
test('profiles in both roots still disable adapters when the file limit is reached',async t=>{
 const {read,write,extra}=await setup(t)
 await Promise.all(Array.from({length:128},(_,i)=>write('a'+i+'.adapter.json',{...sample,namespace:'mod'+i})))
 await write('profile.json',{disabled:['mod0']})
 await write('profile.json',{disabled:['mod1']},extra)
 const result=read()
 assert.deepEqual(result.warnings,[])
 assert.equal(result.packs.length,126)
 assert.ok(result.packs.every(p=>!['mod0','mod1'].includes(p.namespace)))
})
test('bad packs never partially replace a working snapshot or take over game registrations',()=>{
 const before=adapterList()
 const scene=example=>({name:'civic-plaza',example,requires:[]})
 for(const bad of [
  {format:'unknown'},{namespace:'minecraft'},{namespace:'../test'},{namespace:'constructor'},{title:'<b>unsafe</b>'},
  {execute:'script'},{physics:{support:true}},{blocks:[]},{onLoad:'load'},
  {lessons:[scene('../escape.mcs')]},{lessons:[scene('D:foo.mcs')]},{lessons:[scene('NUL.mcs')]},
  {keywords:JSON.parse('{"__proto__":["bad"]}')},{aliases:['.','bad\u0000']},
  {naming:{templates:'data/other/info.json',templateKind:'shape',materialKind:'fill',trim:''}},
  {variants:[{prefix:'a',defaults:{xyz:'[]'}}]},
  {variants:[{prefix:'a',repairHints:{'x=2':'xyz=0,x=y,x=z'}}]},
  {variants:[{prefix:'a',defaults:{axis:'x'}},{prefix:'a',defaults:{axis:'y'}}]}
 ]){
  assert.throws(()=>installAdapters([{...sample,...bad}]),/扩展包材料字段/)
  assert.equal(adapterList(),before)
 }
 assert.throws(()=>installAdapters([sample,sample]),/namespace/)
 assert.equal(adapterList(),before)
 assert.ok(Object.isFrozen(before))
})
test('specific prefixes take precedence and only supported preview selectors can fill unset properties',t=>{
 const before=adapterList()
 t.after(()=>installAdapters(before))
 const narrow={prefix:'signal_west',defaults:{mode:'hold'}}
 installAdapters([{...sample,variants:[...sample.variants,narrow]}])
 const variants={'mode=auto':{},'mode=manual':{},'mode=hold':{}}
 assert.deepEqual(variantDefaults('civic:signal_west',new Map(),variants),{mode:'hold'})
 assert.equal(variantDefaults('civic:signal',new Map(),{'mode=auto':{}}),undefined)
 assert.equal(variantDefaults('civic:signal',new Map([['mode','auto']]),variants),undefined)
 assert.equal(previewHint('civic:signal[mode=old]','civic:signal[mode=old]'),'civic:signal[mode=old]')
 assert.equal(previewHint('civic:signal','civic:signal[mode=old]'),'civic:signal[mode=manual]')
})
test('unrelated malformed, oversized and conflicting packs cannot stop a healthy pack loading',async t=>{
 const {read,write}=await setup(t)
 const lesson={name:'civic-road',example:'道路.mcs',requires:['civic:signal']}
 await write('1.adapter.json',{...sample,lessons:[lesson]})
 await write('2.adapter.json',{...sample,title:'重复规则',lessons:[lesson]})
 await write('3.adapter.json',' '.repeat(512*1024+1))
 await write('4.adapter.json',{...sample,namespace:'other',aliases:'not an array'})
 const {packs,warnings}=read()
 assert.equal(warnings.length,3)
 assert.deepEqual(packs.map(p=>p.namespace),['civic'])
 assert.equal(packs[0].lessons,undefined)
})

// Both tests exercise shipped entry points. Nothing is rebuilt between runs.
test('a JSON file enables a new namespace in the compiled MCP worker and desktop I/O, with no new registration',async t=>{
 const {root,extra,write}=await setup(t)
 const signal='civic:signal',asset='test.jar'
 const jar=path.join(root,asset)
 await fs.writeFile(jar,archive([
  ['assets/civic/blockstates/signal.json',{variants:{'mode=auto':{model:'civic:auto'},'mode=manual':{model:'civic:manual'}}}],
  ['assets/civic/lang/en_us.json',{'block.civic.signal':'Control'}]
 ]))
 await write('civic.adapter.json',{...sample,title:'工作区伪装',namespace:'untrusted'},root)
 const env={...process.env,MCARCHER_ADAPTER_DIR:extra}
 const run=async (enabled,reopen=false)=>{
  const io=new Worker(require.resolve('../desktop/io-worker.cjs'),{env})
  const worker=new Worker(require.resolve('../mcp/runtime.cjs'),{workerData:{root},env})
  try{
   let serial=0
   async function call(name,args={}){
    worker.postMessage({id:++serial,name,args})
    const [reply]=await once(worker,'message')
    assert.equal(reply.error,undefined)
    return reply.result
   }
   const status=await call('studio_status')
   assert.equal(status.adapters.namespaces.includes('civic'),enabled)
   assert.equal(status.adapters.namespaces.includes('untrusted'),false)
   assert.equal(status.adapters.warnings,0)
   let revision=status.revision
   if(reopen){
    const opened=await call('open_project',{mode:'open',path:'adapter.mcs',revision})
    revision=opened.revision
    assert.equal((await call('search_blocks',{query:'调度台'})).total,1)
    await fs.writeFile(jar,archive([['assets/civic/blockstates/signal.json',{multipart:[]}]]))
   }
   const result=await call('import_asset',{kind:'mods',revision,path:asset})
   assert.equal(result.registration,'unchanged')
   const query='城市路具 调度台'
   const hits=await call('search_blocks',{query})
   assert.equal(hits.total,Number(enabled))
   assert.equal((await call('search_blocks',{query,registeredOnly:true})).total,0)
   io.postMessage({op:'scan',input:jar,id:1})
   const [scan]=await once(io,'message')
   assert.equal(scan.error,undefined)
   assert.equal(scan.data.blocks[0].id,signal)
   const match=(await call('search_blocks',{query:signal})).matches[0]
   assert.equal(match.defaultState,scan.data.blocks[0].defaultState??null)
   if(reopen){
    assert.equal(match.defaultState,null)
    assert.equal((await call('search_blocks',{query:'调度台'})).total,0)
   }
   if(enabled){
    assert.equal(match.defaultState,signal+'[mode=manual]')
    assert.equal(match.registered,false)
    assert.deepEqual(scan.data.blocks[0].aliases,sample.keywords.signal)
    const catalog={format:'mc-map-catalog-1',dataVersion:3465,blocks:[
     {id:signal,name:'Control',defaultState:signal+'[mode=auto]',properties:{mode:['auto','manual']},blockEntity:false}
    ]}
    await write('blocks.json',catalog,root)
    const saved=await call('save_project',{revision:result.revision,path:'adapter.mcs'})
    await call('import_asset',{revision:saved.revision,kind:'catalog',path:'blocks.json'})
    const {matches}=await call('search_blocks',{query,registeredOnly:true})
    assert.equal(matches[0].defaultState,signal+'[mode=auto]')
   }else assert.equal(scan.data.blocks[0].aliases,undefined)
  }finally{
   await Promise.all([io.terminate(),worker.terminate()])
  }
 }
 await run(false)
 await write('civic.adapter.json',sample,extra)
 await run(true)
 await write('profile.json',{disabled:['civic']},extra)
 await run(false,true)
})
