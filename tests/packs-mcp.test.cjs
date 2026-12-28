'use strict'
require('./isolate-profile.cjs')
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {Worker}=require('node:worker_threads')
const {once}=require('node:events')
const {temporary,archive}=require('../world/test/fixtures.cjs')
const {installPack,setPackEnabled,removePack}=require('../world/pack-files.cjs')
const {options}=require('../mcp/runtime.cjs')

const name='quay-signal'
const template={anchor:'center',operations:[{
 type:'structure.add',name:'港口标记',x:0,y:1,z:0,boxes:[[0,0,0,0,1,0,'minecraft:yellow_concrete']]
}]}
function note(id=name){
 return ['---','name: '+id,'description: PRIVATE-SIGNAL','metadata:','  mapstudio-mods: quay','---',
  '# 港口标记','## 位置','PRIVATE-CONTENT','~~~mapstudio',JSON.stringify(template),'~~~'].join('\n')
}
const manifest={format:'mcarcher-pack-1',id:'quay-tools',title:'港口设施',version:'1.0.0',
 namespace:'quay',aliases:['临港路具'],keywords:{signal:['塔灯']},documents:['design.md']}
const files={'design.md':note()}
const rootDir=path.resolve(__dirname,'..')

// Run the shipped worker and compiled session. Reconnect for each selection,
// without rebuilding or editing any source or installed application files.
async function fixture(t,isolated=false){
 const {dir,cleanup}=await temporary()
 t.after(cleanup)
 const root=path.join(dir,'workspace'),extra=path.join(dir,'external'),home=path.join(dir,'local')
 const runtime=isolated?path.join(dir,'mcp/runtime.cjs'):require.resolve('../mcp/runtime.cjs')
 await fs.mkdir(root)
 await fs.mkdir(extra)
 if(isolated){
  for(const entry of ['packs','mcp/runtime.cjs','dist/session.cjs']){
   await fs.cp(path.join(rootDir,entry),path.join(dir,entry),{recursive:true})
  }
 }
 async function session(selection,run,environment={}){
  const args=selection?['--skills',selection]:[]
  const workerData=options(['--workspace',root,...args])
  if(!selection)assert.equal(workerData.enabled,undefined)
  const env={...process.env,MCARCHER_PACK_HOME:home,MCARCHER_PACK_DIR:extra,MCARCHER_ADAPTER_DIR:'',...environment}
  const worker=new Worker(runtime,{workerData,env})
  let serial=0
  async function call(name,args={}){
   worker.postMessage({id:++serial,name,args})
   const [reply]=await once(worker,'message')
   if(reply.error)throw Error(reply.error)
   return reply.result
  }
  try{await run(call)}finally{await worker.terminate()}
 }
 async function source(id,which=extra){
  const folder=path.join(which,manifest.id)
  await fs.mkdir(folder)
  await fs.writeFile(path.join(folder,'pack.json'),JSON.stringify(manifest))
  await fs.writeFile(path.join(folder,'design.md'),note(id))
 }
 async function workspace(id){
  const folder=path.join(root,'skills',id)
  await fs.mkdir(folder,{recursive:true})
  await fs.writeFile(path.join(folder,'SKILL.md'),note(id).replace('PRIVATE-CONTENT','PRIVATE-WORKSPACE'))
 }
 return {session,source,workspace,root,dir,home}
}

test('compiled MCP uses pack resources without sharing their private documents or templates implicitly',async t=>{
 const {session,source,root}=await fixture(t)
 await source()
 await fs.writeFile(path.join(root,'signal.jar'),archive([
  ['assets/quay/blockstates/signal.json',{variants:{'':{model:'quay:signal'}}}]
 ]))
 await session(null,async call=>{
  const status=await call('studio_status')
  assert.equal(status.adapters.warnings,0)
  assert.ok(status.adapters.namespaces.includes('quay'))
  assert.ok(status.packs.some(p=>p.id===manifest.id&&p.version==='1.0.0'))
  const listed=await call('list_skills')
  assert.equal(listed.total,13)
  assert.ok(listed.skills.every(d=>d.builtIn&&d.packId))
  assert.doesNotMatch(JSON.stringify([status,listed]),/PRIVATE-|quay-signal|design\.md/)
  await assert.rejects(call('read_skill',{name}),/未启用/)
  await assert.rejects(call('validate_design',{revision:status.revision,template:name,origin:{x:0,y:64,z:0}}),/未启用/)
  await call('import_asset',{revision:status.revision,kind:'mods',path:'signal.jar'})
  const hits=await call('search_blocks',{query:'临港路具 塔灯'})
  assert.equal(hits.matches[0].id,'quay:signal')
  assert.equal(hits.matches[0].registered,false)
 })
 await session(name,async call=>{
  const {revision}=await call('studio_status')
  const listed=await call('list_skills',{query:'临港路具'})
  assert.equal(listed.total,1)
  const [hit]=listed.skills
  assert.equal(hit.packId,manifest.id)
  assert.ok(!hit.builtIn&&hit.template&&!('exercise' in hit))
  const guide=await call('read_skill',{name})
  assert.match(guide.markdown,/PRIVATE-CONTENT/)
  assert.equal(guide.packId,hit.packId)
  assert.deepEqual(JSON.parse((await call('read_skill',{name,part:'template'})).markdown),template)
  const plan=await call('validate_design',{template:name,revision,origin:{x:5,y:64,z:9}})
  assert.ok(plan.valid)
  assert.equal((await call('studio_status')).objects,0)
  const saved=await call('apply_design',{revision,planId:plan.planId})
  assert.equal(saved.ids.length,1)
 })
})

test('desktop and standalone use the same Windows installation without inheriting document grants',async t=>{
 const {dir,session}=await fixture(t)
 const profile=path.join(dir,'MCarcher')
 await installPack(profile,{manifest,files})
 const env={MCARCHER_PACK_HOME:process.platform==='win32'?'':profile,APPDATA:dir}
 await session(null,async call=>{
  assert.ok((await call('studio_status')).packs.some(p=>p.id===manifest.id))
  await assert.rejects(call('read_skill',{name}),/未启用/)
 },env)
 await session(name,async call=>assert.equal((await call('read_skill',{name})).packId,manifest.id),env)
})

test('disabled legacy override restores the bundled namespace instead of removing its materials',async t=>{
 const {dir,session,home}=await fixture(t)
 const rule={format:'mcarcher-adapter-1',namespace:'yuushya',title:'自定名称',lessons:[]}
 await fs.writeFile(path.join(dir,'legacy.adapter.json'),JSON.stringify(rule))
 const env={MCARCHER_ADAPTER_DIR:dir}
 await session(null,async call=>{
  const {packs}=await call('studio_status')
  assert.deepEqual(packs.filter(p=>p.namespace==='yuushya'&&p.rulesLoaded).map(p=>p.id),['legacy-yuushya'])
  assert.equal(packs.find(p=>p.id==='yuushya').rulesLoaded,false)
 },env)
 await setPackEnabled(home,'legacy-yuushya',false)
 await session(null,async call=>{
  const status=await call('studio_status')
  assert.ok(status.adapters.namespaces.includes('yuushya'))
  assert.equal(status.packs.find(p=>p.id==='yuushya').rulesLoaded,true)
  assert.ok(!status.packs.some(p=>p.id==='legacy-yuushya'))
  assert.ok((await call('list_skills',{query:'像素小镇'})).total>0)
 },env)
})

test('only the selected material source is marked loaded across profiles, identical rules and toggles',async t=>{
 const {session,source,dir,home}=await fixture(t)
 await source()
 const profile=path.join(dir,'external','profile.json')
 const local={...manifest,id:'local-quay',documents:[]}
 await installPack(home,{manifest:local,files:{}})
 await installPack(home,{manifest:{...local,id:'versioned-quay',versions:['2.0']},files:{}})
 const check=(winner,count=3)=>session(name,async call=>{
  const {packs,adapters}=await call('studio_status')
  const rules=packs.filter(p=>p.namespace==='quay')
  assert.equal(rules.length,count)
  for(const p of rules)assert.equal(p.rulesLoaded,p.id===winner,p.id)
  assert.equal(adapters.namespaces.includes('quay'),!!winner)
  assert.equal((await call('read_skill',{name})).packId,manifest.id)
 })
 await check(manifest.id)
 await fs.writeFile(profile,JSON.stringify({versions:{quay:'2.0'}}))
 await check('versioned-quay')
 await setPackEnabled(home,'versioned-quay',false)
 await check(manifest.id,2)
 await setPackEnabled(home,'versioned-quay',true)
 await check('versioned-quay')
 await fs.writeFile(profile,JSON.stringify({versions:{quay:'2.0'},disabled:['quay']}))
 await check(undefined)
 await fs.writeFile(profile,JSON.stringify({versions:{quay:'2.1'}}))
 await check(manifest.id)
 await setPackEnabled(home,manifest.id,false)
 await session(name,async call=>{
  const {packs}=await call('studio_status')
  assert.equal(packs.find(p=>p.id==='local-quay').rulesLoaded,true)
  assert.ok(!packs.some(p=>p.id===manifest.id))
  await assert.rejects(call('read_skill',{name}),/未启用/)
 })
})

test('installed pack activation, disabling and removal update the next worker only',async t=>{
 const {home,session}=await fixture(t)
 await installPack(home,{manifest,files})
 await session(name,async call=>{
  assert.equal((await call('list_skills')).total,1)
  await setPackEnabled(home,manifest.id,false)
  assert.equal((await call('read_skill',{name})).packId,manifest.id)
 })
 const unavailable=async call=>{
  const status=await call('studio_status')
  assert.ok(!status.packs.some(p=>p.id===manifest.id))
  assert.ok(!status.adapters.namespaces.includes('quay'))
  assert.deepEqual((await call('list_skills')).unavailable,[name])
  await assert.rejects(call('read_skill',{name}))
 }
 await session(name,unavailable)
 await setPackEnabled(home,manifest.id,true)
 await session(name,async call=>{
  assert.equal((await call('read_skill',{name})).packId,manifest.id)
 })
 await session('none',async call=>{
  assert.equal((await call('list_skills')).total,0)
  assert.ok((await call('studio_status')).packs.some(p=>p.id===manifest.id))
 })
 await removePack(home,manifest.id)
 await session(name,unavailable)
})

test('overlapping workspace and pack names are unavailable, including disabled built-ins',async t=>{
 const {workspace,source,session,home}=await fixture(t)
 await source()
 await workspace(name)
 await workspace('corner-shop')
 await workspace('my-doc')
 await setPackEnabled(home,'architecture',false)
 await session(name+',corner-shop,my-doc',async call=>{
  const page=await call('list_skills')
  assert.deepEqual(page.unavailable,[name,'corner-shop'])
  assert.equal(page.total,1)
  assert.match((await call('read_skill',{name:'my-doc'})).markdown,/PRIVATE-WORKSPACE/)
  await assert.rejects(call('read_skill',{name}),/同名/)
  await assert.rejects(call('read_skill',{name:'corner-shop'}),/未启用/)
  assert.doesNotMatch(JSON.stringify(page),/PRIVATE-/)
 })
})

test('modified bundled text requires an explicit grant and absent built-ins cannot be impersonated',async t=>{
 const {dir,session,source,workspace}=await fixture(t,true)
 const folder=path.join(dir,'packs','architecture')
 await fs.appendFile(path.join(folder,'corner-shop.md'),'\nPRIVATE-MODIFICATION\n')
 await session(null,async call=>{
  const defaults=await call('list_skills')
  assert.equal(defaults.total,12)
  assert.ok(!defaults.skills.some(s=>s.name==='corner-shop'))
  await assert.rejects(call('read_skill',{name:'corner-shop'}),/未启用/)
 })
 await session('corner-shop',async call=>{
  assert.match((await call('read_skill',{name:'corner-shop'})).markdown,/PRIVATE-MODIFICATION/)
  assert.equal((await call('list_skills')).skills[0].builtIn,false)
 })
 await fs.writeFile(path.join(folder,'pack.json'),'invalid')
 await source('corner-shop')
 await workspace('building-design')
 await session('corner-shop,building-design',async call=>{
  assert.deepEqual((await call('list_skills')).unavailable,['corner-shop','building-design'])
  await assert.rejects(call('read_skill',{name:'building-design'}),/未启用/)
  await assert.rejects(call('read_skill',{name:'corner-shop'}),/未启用/)
 })
})
