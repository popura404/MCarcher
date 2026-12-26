'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const os=require('node:os')
const fs=require('node:fs/promises')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const {once}=require('node:events')

async function sandbox(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'mcarcher-'))
 t.after(()=>fs.rm(root,{force:true,recursive:true}))
 return root
}
async function connect(t,root,...flags){
 const child=spawn(process.execPath,[require.resolve('../mcp/stdio.cjs'),'--workspace',root,...flags],{cwd:os.tmpdir(),windowsHide:true})
 const closed=once(child,'exit')
 let stderr='',id=0
 child.stderr.setEncoding('utf8').on('data',s=>stderr+=s)
 const waiting=new Map()
 child.on('exit',()=>{for(const reject of waiting.values())reject.fail(Error(stderr||'MCP exited'))})
 createInterface({input:child.stdout}).on('line',line=>{
  const m=JSON.parse(line)
  const task=waiting.get(m.id);waiting.delete(m.id)
  if(m.error)task.fail(Error(m.error.message))
  else task.resolve(m.result)
 })
 async function stop(){
  child.stdin.end()
  const [code]=await closed
  assert.equal(code,0,stderr)
 }
 t.after(async()=>{if(child.exitCode===null)await stop()})
 function rpc(method,params={}){
  return new Promise((resolve,fail)=>{
   waiting.set(++id,{resolve,fail})
   child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
  })
 }
 async function raw(name,args={}){return rpc('tools/call',{name,arguments:args})}
 async function call(name,args={}){
  const r=await raw(name,args)
  if(r.isError)throw Error(r.content[0].text)
  assert.deepEqual(JSON.parse(r.content[0].text),r.structuredContent)
  return r.structuredContent
 }
 const hello=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}})
 assert.equal(hello.serverInfo.name,'mcarcher')
 child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
 return {rpc,call,raw,stop}
}
const road={type:'road.add',name:'滨河大道',points:[[-16,64,0],[24,64,0]],width:7,sidewalk:2,lamps:false}
const shop={type:'building.add',style:'shop',x:1,y:64,z:-20,width:13,depth:13,floors:2}
const settings={timeout:45000}

test('real stdio: schema, atomic validation, IDs, sampling, section PNG, save and resume',settings,async t=>{
 const root=await sandbox(t)
 const {call,raw,rpc,stop}=await connect(t,root)
 const names=(await rpc('tools/list')).tools.map(t=>t.name)
 assert(names.includes('apply_design')&&!names.includes('submit_design'))
 const {revision}=await call('studio_status')
 assert.equal((await call('read_map')).total,0)
 assert.equal((await call('design_schema',{topic:'road'})).operations[0].type,'road.add')
 await assert.rejects(call('apply_design',{revision,operations:[road,{...shop,width:1}]}))
 assert.equal((await call('studio_status')).objects,0)
 const plan=await call('validate_design',{revision,operations:[road,shop]})
 assert(plan.valid);assert.equal(plan.revision,revision)
 const applied=await call('apply_design',{revision,planId:plan.planId})
 assert(applied.applied);assert.equal(applied.ids.length,2)
 await assert.rejects(call('apply_design',{revision,planId:plan.planId}),/Stale/)
 const [id,b]=applied.ids
 assert.equal((await call('read_object',{id})).width,7)
 assert.equal((await call('inspect_road',{id})).peakSlope,0)
 assert((await call('inspect_building',{id:b,level:0})).plan)
 const nearby=await call('read_map',{x:0,z:0,radius:5})
 assert.equal(nearby.total,1);assert(!nearby.schema)
 const point=await call('read_blocks',{points:[[0,64,0]]})
 assert.equal(point.blocks[0].source,'design')
 const png=await raw('capture_view',{x:0,z:0,size:32,y:70})
 assert.equal(png.content[1].mimeType,'image/png')
 assert(png.content[1].data.startsWith('iVBORw0KGgo'))
 assert(!JSON.stringify(png.structuredContent).includes('iVBOR'))
 const opened=await call('save_project',{revision:applied.revision,path:'design/街区.mcs'})
 assert(opened.bytes>0)
 await stop()
 const client=await connect(t,root,'--project','design/街区.mcs','--skills','street-layout,corner-shop')
 const info=await client.call('studio_status')
 assert.equal(info.objects,2);assert.equal(info.dirty,false)
 assert.equal((await client.call('list_skills')).total,2)
 assert.equal((await client.call('read_object',{id})).name,road.name)
 const result=await client.call('apply_design',{revision:info.revision,operations:[{type:'edit',id,set:{width:5}}]})
 await client.call('save_project',{revision:result.revision})
 assert.equal((await client.call('read_object',{id})).width,5)
})

test('world export, read-only world session and non-destructive file boundaries',settings,async t=>{
 const root=await sandbox(t)
 const {call}=await connect(t,root,'--skills','none')
 const start=await call('studio_status')
 assert.equal((await call('list_skills')).total,0)
 const {revision}=await call('apply_design',{revision:start.revision,operations:[shop]})
 for(const file of ['../bad.mcs','disallowed/.hidden.mcs','path:bad.mcs','C:\\bad.mcs','x.js']){
  await assert.rejects(call('save_project',{revision,path:file}))
 }
 await assert.rejects(call('open_project',{revision,mode:'new'}),/Unsaved/)
 const dry=await call('export_design',{revision,format:'world',dryRun:true})
 assert(dry.valid&&dry.count>0)
 const world=await call('export_design',{revision,format:'world',path:'Town'})
 assert(world.valid);assert.equal(world.count,dry.count)
 await assert.rejects(call('export_design',{revision,format:'world',path:'Town'}))
 await assert.rejects(call('save_project',{revision,path:'Town/spare.mcs'}))
 const saved=await call('save_project',{revision,path:'draft.mcs'})
 const current=await call('open_project',{revision:saved.revision,mode:'world',path:'Town'})
 assert.equal(current.world.dataVersion,3465)
 assert.equal(current.world.cache.decoded,0)
 assert.equal((await call('read_blocks',{points:[[1,64,-20]],layer:'world'})).blocks[0].source,'world')
 const after=await call('studio_status')
 assert(after.world.cache.decoded>0)
 const linked=await call('save_project',{revision:current.revision,path:'linked.mcs'})
 await assert.rejects(call('save_project',{revision:current.revision}),/Stale/)
 const lock=path.join(root,'linked.mcs.mcarcher-lock')
 await fs.writeFile(lock,'active')
 await assert.rejects(call('save_project',{revision:linked.revision}),/locked/)
 assert.equal(await fs.readFile(lock,'utf8'),'active')
 await fs.unlink(lock)
 await fs.writeFile(path.join(root,'linked.mcs'),'modified by a different process')
 await assert.rejects(call('save_project',{revision:linked.revision}),/changed on disk/)
 assert.equal(await fs.readFile(path.join(root,'linked.mcs'),'utf8'),'modified by a different process')
})

test('revision fencing, enabled templates, protected areas, undo and redo',settings,async t=>{
 const root=await sandbox(t),{call}=await connect(t,root)
 const start=await call('studio_status')
 const meta=await call('list_skills')
 assert.equal(meta.total,13)
 assert(!JSON.stringify(meta).includes('operations'))
 const spec={template:'corner-shop',origin:{x:-100,y:64,z:-100}}
 const plan=await call('validate_design',{revision:start.revision,...spec})
 assert(plan.valid)
 const {revision}=await call('apply_design',{revision:start.revision,planId:plan.planId})
 const zone=await call('manage_design',{revision,action:'protect',area:{minX:-1,maxX:1,minY:62,maxY:66,minZ:-1,maxZ:1}})
 await assert.rejects(call('apply_design',{revision:zone.revision,operations:[road]}),/保护区/)
 const undone=await call('manage_design',{revision:zone.revision,action:'undo'})
 assert.equal(undone.zones,0)
 const redo=await call('manage_design',{revision:undone.revision,action:'redo'})
 assert.equal(redo.zones,1)
 const cleared=await call('manage_design',{revision:redo.revision,action:'unprotect',id:zone.id})
 const commit=()=>call('apply_design',{revision:cleared.revision,operations:[road]})
 const pair=await Promise.allSettled([commit(),commit()])
 assert.deepEqual(pair.map(i=>i.status),['fulfilled','rejected'])
 assert.match(pair[1].reason.message,/Stale/)
})
