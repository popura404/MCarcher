'use strict'
require('./isolate-profile.cjs')
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {once}=require('node:events')
const {Worker}=require('node:worker_threads')
const {temporary,archive}=require('../world/test/fixtures.cjs')
const {validateManifest,validateGeneratorDefaults,listGenerators,resolveGenerator,packSummary,
 generatorRefPattern,packVersionPattern,packDigestPattern}=require('../world/packs.cjs')
const {manifestZip,readPack,installPack,removePack,setPackEnabled}=require('../world/pack-files.cjs')
const {packManager}=require('../desktop/pack-manager.cjs')

const defaults={counts:{warehouse:0,residential:6,shop:0},estate:{
 layout:'rows',crowding:62,building:{width:17,depth:17,floors:6,plinthHeight:1},
 wall:{style:'brick',height:3,thickness:1,postEvery:6},walk:{mainWidth:3,branchWidth:2,surface:'plain'}
}}
const generator={type:'estate',version:1,id:'work-unit-1990s',defaults}
const manifest={format:'mcarcher-pack-2',id:'qingyin-residential',title:'青荫里住宅与街景',
 version:'1.0.0',documents:[],generators:[generator]}
const ref=manifest.id+'/'+generator.id+'@1'
const doc='---\nname: brochure-qa\ndescription: 合成测试文档\n---\n# 样例\nPRIVATE-PACK-DOCUMENT'
const data=(m=manifest)=>({manifest:m,files:{}})
const input=d=>({...manifest,generators:[{...generator,defaults:d}]})
async function fixture(t){
 const {dir,cleanup}=await temporary()
 t.after(cleanup)
 const home=path.join(dir,'profile'),extra=path.join(dir,'extra'),root=path.join(dir,'workspace')
 for(const folder of [home,extra,root])await fs.mkdir(folder)
 process.env.MCARCHER_PACK_HOME=home
 process.env.MCARCHER_PACK_DIR=extra
 const manager=()=>packManager(home,async()=>{})
 return {dir,home,extra,root,manager,file:path.join(dir,'source.zip')}
}

test('D01 · 参数包独立分派，v1 不接收生成器，默认参数逐层限制类型、范围和可写字段',async t=>{
 const {home}=await fixture(t)
 assert.deepEqual(validateManifest(manifest,{}),[])
 assert.ok(generatorRefPattern.test(ref)&&packVersionPattern.test(manifest.version))
 for(const era of ['factory','nineties','garden','tower','renewal']){
  validateGeneratorDefaults({era})
  validateGeneratorDefaults({era,counts:{residential:32},estate:{minGap:32,greenReservePercent:100,
   layout:'staggered',wall:{style:'rail'},walk:{mainWidth:7,branchWidth:5,surface:'stone'}}})
 }
 validateGeneratorDefaults({estate:{wall:{style:'hedge'},walk:{mainWidth:5,branchWidth:4,surface:'brick'}}})
 const invalid=[
  {...manifest,format:'mcarcher-pack-1'},{...manifest,format:'mcarcher-pack-3'},
  {...manifest,version:undefined},{...manifest,version:'../bad'},{...manifest,id:'../unsafe'},
  {...manifest,namespace:'example'},{...manifest,riverPresets:[]},{...manifest,script:'run.js'},
  {...manifest,generators:[]},{...manifest,generators:[generator,generator]},
  {...manifest,generators:Array.from({length:33},(_,i)=>({...generator,id:'sample-'+i}))},
  ...[{type:'plugin'},{version:2},{version:'1'},{id:'bad/id'},{id:'a'.repeat(65)},
   {command:'run'},{path:'module.js'}].map(extra=>({...manifest,generators:[{...generator,...extra}]})),
  ...[null,{},[],{era:'other'},{estateKey:'project-name'},{counts:{warehouse:1}},{counts:{residential:0}},
   {counts:{residential:33}},{counts:{shop:'0'}},{ticket:'x'},JSON.parse('{"__proto__":{"era":"tower"}}'),
   ...[{gates:[]},{key:'demo'},{boundary:{}},{layout:'unknown'},{minGap:0},{greenReservePercent:101},
    {crowding:63.5},{building:{width:10}},{building:{depth:32}},{building:{floors:49}},{building:{plinthHeight:5}},
    {wall:{style:'air'}},{wall:{height:13}},{wall:{thickness:0}},{wall:{postEvery:13}},{wall:{material:'stone'}},
    {walk:{mainWidth:4}},{walk:{mainWidth:3,branchWidth:4}},{walk:{branchWidth:6}},{walk:{surface:'glass'}},
    {walk:{surface:'plain',id:'path'}}].map(estate=>({estate}))
  ].map(input)
 ]
 for(const m of invalid){
  assert.throws(()=>validateManifest(m,{}))
  await assert.rejects(installPack(home,data(m)))
 }
 assert.deepEqual(await fs.readdir(home),[])
})

test('D01 · ZIP 和目录内容摘要一致，文档或参数变更必须产生新摘要，附带脚本不可导入',async t=>{
 const {dir,file,home}=await fixture(t)
 const folder=path.join(dir,'folder')
 await fs.mkdir(folder)
 const m={...manifest,documents:['note.md']}
 await fs.writeFile(path.join(folder,'pack.json'),JSON.stringify(m,null,2))
 await fs.writeFile(path.join(folder,'note.md'),doc)
 const a=await readPack(folder)
 assert.match(a.digest,packDigestPattern)
 const reordered=Object.fromEntries(Object.entries(m).reverse())
 const zip=[['wrapper/',Buffer.alloc(0),0],['wrapper/pack.json',reordered],['wrapper/note.md',doc]]
 await fs.writeFile(file,archive(zip))
 assert.equal((await readPack(file)).digest,a.digest)
 await fs.writeFile(path.join(folder,'note.md'),doc+' new')
 assert.notEqual((await readPack(folder)).digest,a.digest)
 await fs.writeFile(path.join(folder,'note.md'),doc)
 await fs.writeFile(path.join(folder,'pack.json'),JSON.stringify({...m,generators:[{...generator,defaults:{era:'garden'}}]}))
 assert.notEqual((await readPack(folder)).digest,a.digest)
 await fs.writeFile(path.join(folder,'run.js'),'throw Error()')
 await assert.rejects(readPack(folder),/只能包含/)
 for(const extra of ['wrapper/run.js','run.js','wrapper/private/asset.json']){
  await fs.writeFile(file,archive([...zip,[extra,'unlisted']]))
  await assert.rejects(readPack(file),/只能包含/)
 }
 a.manifest.generators[0].defaults.estate.crowding++
 await assert.rejects(installPack(home,a),/预览不一致/)
 assert.deepEqual(await fs.readdir(home),[])
})

test('D01 · 同编号包单独审核更新、过期保护、重启回滚、停用保留与卸载清理',async t=>{
 const {manager,file,home}=await fixture(t)
 const id=manifest.id,host=manager()
 await fs.writeFile(file,manifestZip(manifest))
 const first=await host.prepare(file)
 await host.change({action:'install',token:first.token})
 await assert.rejects(host.prepare(file,id),/内容不同/)
 const update={...input({era:'garden'}),version:'2.0.0'}
 await fs.writeFile(file,manifestZip(update))
 const preview=await host.prepare(file,id)
 assert.deepEqual(preview.replace,{digest:first.digest,version:manifest.version,rollback:false})
 const other=manager(),stale=await other.prepare(file,id)
 await assert.rejects(host.change({action:'install',token:preview.token}))
 await host.change({action:'replace',token:preview.token})
 await assert.rejects(other.change({action:'replace',token:stale.token}),/变化/)
 await assert.rejects(host.verifyGenerator({ref,version:manifest.version,digest:first.digest}))
 const restarted=manager(),active=()=>restarted.get().packs.find(p=>p.manifest.id===id)
 assert.equal(active().previous.digest,first.digest)
 assert.equal(active().digest,preview.digest)
 await restarted.change({action:'toggle',id,enabled:false})
 const rollback=await restarted.prepare(null,id,true)
 assert.equal(rollback.replace.rollback,true)
 assert.equal(rollback.digest,first.digest)
 await restarted.change({action:'replace',token:rollback.token})
 assert.equal(active().digest,first.digest)
 assert.equal(active().enabled,false)
 assert.equal(active().previous.digest,preview.digest)
 await restarted.change({action:'toggle',id,enabled:true})
 await restarted.verifyGenerator({ref,version:manifest.version,digest:first.digest})
 await restarted.change({action:'remove',id})
 const config=JSON.parse(await fs.readFile(path.join(home,'mcarcher-packs.json'),'utf8'))
 assert.deepEqual(config.installed,[])
 assert.equal(config.previous,undefined)
})

test('D01 · 桌面预览与安装绑定同一快照，重启、停用和卸载后不会使用旧引用',async t=>{
 const {manager,file,home}=await fixture(t)
 const host=manager(),id=manifest.id
 await fs.writeFile(file,manifestZip(manifest))
 const preview=await host.prepare(file)
 assert.deepEqual(preview.names,[])
 assert.match(preview.digest,packDigestPattern)
 preview.manifest.generators[0].defaults.estate.crowding=97
 await fs.writeFile(file,manifestZip(input({era:'tower'})))
 await assert.rejects(host.change({action:'install',token:'unknown'}))
 await host.change({action:'install',token:preview.token})
 await assert.rejects(host.change({action:'install',token:preview.token}))
 const current=manager()
 const list=()=>current.get().packs
 assert.deepEqual(resolveGenerator(ref,list()),{...generator,ref,digest:preview.digest,packId:id,packVersion:manifest.version})
 const snapshot=listGenerators()
 snapshot[0].defaults.estate.crowding=95
 assert.equal(resolveGenerator(ref).defaults.estate.crowding,62)
 for(const bad of [ref+'0',ref.replace('@1','@2'),'unknown/'+generator.id+'@1',generator.id])assert.throws(()=>resolveGenerator(bad))
 assert.throws(()=>listGenerators([...list(),...list()]),/冲突/)
 assert.throws(()=>listGenerators(list().map(p=>({...p,digest:'forged'}))),/摘要/)
 assert.deepEqual(packSummary().find(p=>p.id===id),{id,version:manifest.version,digest:preview.digest,generators:[ref]})
 const saved=await fs.readFile(path.join(home,'mcarcher-packs.json'),'utf8')
 assert.doesNotMatch(saved,/source\.zip|profile|wrapper|token|digest/)
 await assert.rejects(current.prepare(file),/已存在/)
 await current.change({action:'toggle',id,enabled:false})
 assert.deepEqual(listGenerators(list()),[])
 assert.throws(()=>resolveGenerator(ref),/启用/)
 await current.change({action:'toggle',id,enabled:true})
 assert.equal(resolveGenerator(ref).digest,preview.digest)
 await current.change({action:'remove',id})
 assert.throws(()=>resolveGenerator(ref,list()),/启用/)
 const second=await current.prepare(file)
 assert.notEqual(second.digest,preview.digest)
 await current.change({action:'install',token:second.token})
 assert.equal(resolveGenerator(ref).digest,second.digest)
 await assert.rejects(host.change({action:'remove',id}),/已变化/)
 assert.equal(resolveGenerator(ref,manager().get().packs).digest,second.digest)
})

test('D01 · 桌面确认前只读复核已选版本，其他进程停用、卸载或替换包时拒绝旧候选',async t=>{
 const {home,manager}=await fixture(t)
 await installPack(home,data())
 const host=manager(),initial=host.get()
 const {packVersion:version,digest}=resolveGenerator(ref,initial.packs)
 const pin={ref,version,digest},verify=()=>host.verifyGenerator(pin)
 assert.equal(await verify(),true)
 for(const bad of [null,{ref},{...pin,path:'other'},{...pin,version:'2'},{...pin,digest:'0'.repeat(64)}])
  await assert.rejects(host.verifyGenerator(bad),/生成器/)
 await setPackEnabled(home,manifest.id,false)
 await assert.rejects(verify(),/重启编辑器.*重新试算/)
 await setPackEnabled(home,manifest.id,true)
 assert.equal(await verify(),true)
 await removePack(home,manifest.id)
 await assert.rejects(verify(),/重启编辑器.*重新试算/)
 await installPack(home,data(input({era:'tower'})))
 await assert.rejects(verify(),/重启编辑器.*重新试算/)
 assert.equal(host.get(),initial)
 assert.equal(resolveGenerator(ref).digest,digest)
 const updated=manager()
 const current=resolveGenerator(ref,updated.get().packs)
 assert.notEqual(current.digest,digest)
 await assert.rejects(host.verifyGenerator({...pin,digest:current.digest}),/生成器/)
 assert.equal(await updated.verifyGenerator({...pin,digest:current.digest}),true)
})

test('D01 · 同名外部旧包既不能抢占已安装生成器，也不能在卸载后自动接管',async t=>{
 const {home,manager,file,extra}=await fixture(t)
 const id=manifest.id
 await fs.writeFile(file,manifestZip(manifest))
 const initial=manager(),preview=await initial.prepare(file)
 await fs.writeFile(path.join(extra,'old.zip'),manifestZip({...manifest,version:'0.8'}))
 await assert.rejects(initial.change({action:'install',token:preview.token}),/已被占用/)
 assert.throws(()=>resolveGenerator(ref),/启用/)
 assert.deepEqual(await fs.readdir(home),[])
 await installPack(home,data())
 const host=manager()
 const collision=host.get().packs.find(p=>p.manifest.id===id)
 assert.ok(collision.conflict&&!collision.enabled&&collision.origin==='local')
 assert.throws(()=>resolveGenerator(ref,host.get().packs))
 await assert.rejects(host.change({action:'toggle',id,enabled:true}),/冲突/)
 await host.change({action:'remove',id})
 assert.throws(()=>resolveGenerator(ref,manager().get().packs))
 await host.change({action:'toggle',id,enabled:true})
 assert.equal(resolveGenerator(ref).packVersion,'0.8')
})

test('D01 · 预览后出现同名文档拒绝安装，既有冲突可卸载，解析失败不回退旧包',async t=>{
 const {home,manager,file,extra}=await fixture(t)
 const m={...manifest,documents:['note.md']}
 await fs.writeFile(file,archive([['pack.json',m],['note.md',doc]]))
 const host=manager(),preview=await host.prepare(file)
 const duplicate=path.join(extra,'duplicate.zip')
 await fs.writeFile(duplicate,archive([['pack.json',{...m,id:'another-pack'}],['note.md',doc]]))
 await assert.rejects(host.change({action:'install',token:preview.token}),/文档编号已被使用/)
 assert.deepEqual(await fs.readdir(home),[])
 await installPack(home,{manifest:m,files:{'note.md':doc}})
 const next=manager(),id=m.id
 const item=next.get().packs.find(p=>p.manifest.id===id)
 assert.ok(item.conflict&&!item.enabled&&item.origin==='local')
 assert.deepEqual(item.files,{})
 await next.change({action:'remove',id})
 await fs.writeFile(duplicate,manifestZip({...manifest,version:'0.9'}))
 await installPack(home,{manifest:m,files:{'note.md':'missing metadata'}})
 assert.throws(()=>resolveGenerator(ref,manager().get().packs),/启用/)
})

test('D01 · 独立 MCP 只列可用生成器引用及摘要，不隐式授权包文档',async t=>{
 const {home,root}=await fixture(t)
 const m={...manifest,documents:['note.md']}
 await installPack(home,{manifest:m,files:{'note.md':doc}})
 async function status(){
  const worker=new Worker(require.resolve('../mcp/runtime.cjs'),{workerData:{root},env:{...process.env}})
  try{
   worker.postMessage({id:1,name:'studio_status',args:{}})
   const [reply]=await once(worker,'message')
   assert.equal(reply.error,undefined)
   worker.postMessage({id:2,name:'read_skill',args:{name:'brochure-qa'}})
   const [denied]=await once(worker,'message')
   assert.match(denied.error,/未启用/)
   assert.doesNotMatch(JSON.stringify(reply.result.packs),/PRIVATE-PACK|brochure-qa|note\.md|defaults|\.zip/)
   return reply.result.packs.find(p=>p.id===manifest.id)
  }finally{await worker.terminate()}
 }
 const entry=await status()
 assert.deepEqual(entry.generators,[ref])
 assert.match(entry.digest,packDigestPattern)
 await removePack(home,manifest.id)
 assert.equal(await status(),undefined)
})

test('D01 · 独立 MCP 在同一连接内复核磁盘上的启用状态和内容，不应用旧的小区候选',async t=>{
 const {home,root}=await fixture(t)
 const {estateSite}=await import('./fixtures/estate.mjs'),{bundle}=await import('./bundle.mjs')
 const {initialView,serialize}=bundle("export {initialView,serialize} from './src/model'")
 const {project,spec}=estateSite()
 const plain=structuredClone(spec)
 spec.estate.generator={ref}
 await fs.writeFile(path.join(root,'roads.mcs'),serialize(project,initialView()))
 await installPack(home,data())
 const worker=new Worker(require.resolve('../mcp/runtime.cjs'),{workerData:{root,project:'roads.mcs'},env:{...process.env}})
 t.after(()=>worker.terminate())
 let id=0
 async function call(name,args={}){
  worker.postMessage({id:++id,name,args})
  const [reply]=await once(worker,'message')
  if(reply.error)throw Error(reply.error)
  return reply.result
 }
 const {revision}=await call('studio_status')
 const plan=()=>call('plan_district',{revision,...spec})
 const {districtId:unrelated}=await call('plan_district',{revision,...plain})
 const {districtId:initial,ready}=await plan()
 assert.ok(ready)
 const apply=districtId=>call('apply_district',{districtId,revision,confirm:true})
 await setPackEnabled(home,manifest.id,false)
 await assert.rejects(plan(),/重启.*重新试算/)
 await setPackEnabled(home,manifest.id,true)
 await assert.rejects(apply(initial),/已过期/)
 assert.ok((await call('cancel_district',{revision,districtId:unrelated})).cancelled)
 const {districtId}=await plan()
 await setPackEnabled(home,manifest.id,false)
 await assert.rejects(call('replan_district',{revision,districtId,edit:{estate:{gateOffset:56}}}),/重启.*重新试算/)
 await setPackEnabled(home,manifest.id,true)
 const {districtId:removed}=await plan()
 await removePack(home,manifest.id)
 await assert.rejects(apply(removed),/重启.*重新试算/)
 await installPack(home,data())
 const {districtId:before}=await plan()
 await removePack(home,manifest.id)
 await installPack(home,data(input({era:'garden'})))
 await assert.rejects(apply(before),/重启.*重新试算/)
 assert.equal((await call('studio_status')).revision,revision)
 await removePack(home,manifest.id)
 await installPack(home,data())
 await assert.rejects(apply(before),/已过期/)
 assert.ok((await apply((await plan()).districtId)).applied)
})
