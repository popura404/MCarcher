'use strict'
require('./isolate-profile.cjs')
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const os=require('node:os')
const fs=require('node:fs/promises')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const {once}=require('node:events')
const {metadata,region,chunk,section}=require('../world/test/fixtures.cjs')
const {options}=require('../mcp/runtime.cjs')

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
 assert.equal(hello.serverInfo.version,require('../package.json').version)
 child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
 return {rpc,call,raw,stop}
}
const road={type:'road.add',name:'滨河大道',points:[[-16,64,0],[24,64,0]],width:7,sidewalk:2,lamps:false}
const shop={type:'building.add',style:'shop',x:1,y:64,z:-20,width:13,depth:13,floors:2}
const settings={timeout:45000}

test('MCP 路网试算可分页、取消、确认、撤销和重做，首升 v4 保留原文件',settings,async t=>{
 const root=await sandbox(t),{call,raw}=await connect(t,root)
 const start=await call('studio_status')
 const {revision}=await call('save_project',{revision:start.revision,path:'original.mcs'})
 const original=await fs.readFile(path.join(root,'original.mcs'))
 const area={minX:-80,minY:48,minZ:-64,maxX:79,maxY:104,maxZ:63}
 const from={x:-58,y:64,z:0},to={x:58,y:64,z:0}
 const spec={area,auto:{connections:[from,to],grades:{L4:{}},seed:1997}}
 const candidate=await call('preview_network',{revision,spec})
 assert.equal(candidate.revision,revision)
 assert.ok(candidate.ready)
 const ref={networkId:candidate.networkId,revision}
 const page=await call('inspect_network',{...ref,topic:'path',routeId:'external',limit:4})
 assert.equal(page.data.length,4)
 assert.equal(page.total,117)
 assert.deepEqual(page.data[0],from)
 assert.ok(page.hasMore)
 assert.ok((await raw('apply_network',ref)).isError)
 await call('cancel_network',ref)
 await assert.rejects(call('inspect_network',ref),/失效|取消/)
 assert.equal((await call('studio_status')).revision,revision)
 const next=await call('preview_network',{revision,spec})
 const done=await call('apply_network',{revision,networkId:next.networkId,confirm:true})
 assert.equal(done.ids.length,1)
 assert.equal((await call('studio_status')).undo,start.undo+1)
 const read={revision:done.revision,area,roadId:done.ids[0]}
 assert.equal((await call('inspect_network',{...read,topic:'ports'})).total,2)
 assert.equal((await call('inspect_network',{...read,topic:'section'})).total,3)
 assert.equal((await call('inspect_network',{...read,layer:2})).total,0)
 assert.ok((await raw('inspect_network',{...read,topic:'unknown'})).isError)
 const back=await call('manage_design',{revision:done.revision,action:'undo'})
 assert.equal((await call('inspect_network',{revision:back.revision,area})).total,0)
 const redo=await call('manage_design',{revision:back.revision,action:'redo'})
 await assert.rejects(call('save_project',{revision:redo.revision}),/新文件/)
 await call('save_project',{revision:redo.revision,path:'network.mcs'})
 assert.deepEqual(await fs.readFile(path.join(root,'original.mcs')),original)
 const fresh=await connect(t,root,'--project','network.mcs')
 const again=await fresh.call('studio_status')
 assert.equal(again.format,'mc-map-studio-4')
 const reopened=await fresh.call('inspect_network',{revision:again.revision,area,grade:'L4'})
 assert.equal(reopened.data[0].id,done.ids[0])
 assert.equal(reopened.nodes,2)
})

test('standalone style tools keep preset and object changes separate, with explicit consent over stdio',settings,async t=>{
 const root=await sandbox(t),{call,rpc}=await connect(t,root)
 const {tools}=await rpc('tools/list')
 for(const [name,readOnly] of [['list_styles',true],['edit_style',false],['preview_style',true],['apply_style',false],['cancel_style',false]])
  assert.equal(tools.find(tool=>tool.name===name).annotations.readOnlyHint,readOnly)
 const {revision:start}=await call('studio_status')
 const added=await call('apply_design',{revision:start,operations:[road,shop]})
 const [id,shopId]=added.ids
 const {styles}=await call('list_styles')
 const ref={id:styles[0].id,revision:styles[0].revision}
 const copy=await call('edit_style',{revision:added.revision,action:'copy',ref,name:'老街'})
 const revision=copy.revision
 const request={revision,ref:{id:copy.style.id,revision:1},target:{id}}
 const before=await call('studio_status')
 const p=await call('preview_style',request)
 assert.ok(p.ready)
 assert.deepEqual(p.affected,[id])
 assert.equal(p.changes[0].after.material,styles[0].road.material)
 assert.equal('points' in p.changes[0].after,false)
 assert.deepEqual(await call('studio_status'),before)
 await assert.rejects(call('apply_style',{revision,previewId:p.previewId}),/confirm/)
 await assert.rejects(call('apply_style',{revision,previewId:p.previewId,confirm:false}),/confirm/)
 await call('cancel_style',{revision,previewId:p.previewId})
 await assert.rejects(call('apply_style',{revision,previewId:p.previewId,confirm:true}),/过期/)
 const r=await call('preview_style',request)
 const accepted=await call('apply_style',{revision,previewId:r.previewId,confirm:true})
 assert.ok(accepted.applied)
 assert.equal((await call('studio_status')).undo,before.undo+1)
 const painted=await call('read_object',{id})
 assert.equal(painted.material,styles[0].road.material)
 assert.deepEqual(painted.points,road.points)
 const extracted=await call('edit_style',{action:'extract',revision:accepted.revision,objectId:shopId,name:'老街商铺'})
 assert.deepEqual(extracted.style.appliesTo,['shop'])
 const deleted=await call('edit_style',{revision:extracted.revision,action:'delete',ref:request.ref})
 assert.ok(deleted.changed)
 assert.equal((await call('read_object',{id})).material,painted.material)
 await assert.rejects(call('preview_style',{...request,revision:deleted.revision}),/已删除/)
 assert.deepEqual(await fs.readdir(root),[])
})

test('standalone neighborhood preview, explicit confirmation, cancellation and single undo over stdio',settings,async t=>{
 const root=await sandbox(t),{call,rpc}=await connect(t,root)
 const {tools}=await rpc('tools/list')
 for(const [name,readOnly] of [['plan_district',true],['apply_district',false],['cancel_district',false]])
  assert.equal(tools.find(o=>o.name===name).annotations.readOnlyHint,readOnly)
 const area={minX:-112,maxX:111,minZ:-96,maxZ:95,minY:-64,maxY:319}
 const connections=[{x:-100,y:64,z:0},{x:99,y:64,z:0}]
 const {revision:start}=await call('studio_status')
 const {revision}=await call('manage_design',{revision:start,action:'protect',name:'保留公园',area:{...area,minX:-32,maxX:-10,minZ:-16,maxZ:15}})
 const request={area,revision,connections,seed:1997,counts:{},spacing:0}
 const before=await call('studio_status')
 const p=await call('plan_district',request)
 assert.equal(p.ready,true,JSON.stringify(p.issues))
 assert.equal(p.connected,true)
 assert.equal(p.revision,revision)
 assert.equal(p.roads.length,1)
 assert.ok(p.roads[0].detour)
 assert.equal(p.batches[0].ids[0],p.roads[0].objectId)
 assert.ok(!('evidence' in p))
 assert.ok(!('planId' in p))
 assert.deepEqual(await call('studio_status'),before)
 await assert.rejects(call('apply_design',{revision,planId:p.districtId}),/expired|found|unknown|过期/i)
 const action={revision,districtId:p.districtId}
 await assert.rejects(call('apply_district',action),/confirm/)
 await assert.rejects(call('apply_district',{...action,confirm:false}),/confirm/)
 assert.equal((await call('cancel_district',action)).cancelled,true)
 await assert.rejects(call('apply_district',{...action,confirm:true}),/过期/)
 assert.deepEqual(await call('studio_status'),before)
 assert.deepEqual(await fs.readdir(root),[])
 const next=await call('plan_district',request)
 const candidate=await call('inspect_district',{revision,districtId:next.districtId,area})
 assert.equal(candidate.scope,'candidate')
 const apply={revision,districtId:next.districtId,confirm:true}
 const done=await call('apply_district',apply)
 assert.notEqual(done.revision,revision)
 assert.deepEqual(done.objectIds,next.batches[0].ids)
 assert.equal(done.added,1)
 assert.equal((await call('studio_status')).undo,before.undo+1)
 assert.deepEqual((await call('read_object',{id:done.objectIds[0]})).points,next.roads[0].points.map(({x,y,z})=>[x,y,z]))
 await assert.rejects(call('apply_district',apply),/Stale/)
 await assert.rejects(call('apply_district',{...apply,revision:done.revision}),/过期/)
 const rolled=await call('manage_design',{revision:done.revision,action:'undo'})
 assert.equal(rolled.objects,0)
 assert.equal(rolled.undo,before.undo)
 const redone=await call('manage_design',{revision:rolled.revision,action:'redo'})
 assert.equal(redone.objects,done.added)
 const saved=await call('save_project',{revision:redone.revision,path:'review.mcs'})
 const reopened=await call('open_project',{revision:saved.revision,mode:'open',path:'review.mcs'})
 assert.equal(reopened.objects,1)
 assert.equal(reopened.zones,1)
 assert.deepEqual(await fs.readdir(root),['review.mcs'])
})

const riverPrompt='沿河建一片九十年代工业区。仓库靠货运路，工人住宅靠东，沿街放几间商铺。保留旧厂房和河岸绿带，别堵住原来的入口。'
const riverArea={minX:-224,maxX:223,minZ:-144,maxZ:143,minY:-64,maxY:319}
async function riverSession(t,contents){
 const root=await sandbox(t)
 const bytes=contents??await fs.readFile(path.join(__dirname,'../docs/examples/v0.6-site.mcs'))
 await fs.writeFile(path.join(root,'site.mcs'),bytes)
 const client=await connect(t,root,'--project','site.mcs')
 const before=await client.call('studio_status')
 async function unchanged(){
  assert.deepEqual(await fs.readFile(path.join(root,'site.mcs')),bytes)
  assert.deepEqual(await fs.readdir(root),['site.mcs'])
 }
 return {...client,root,unchanged,before}
}

test('河岸规划经真实 stdio 先澄清再预览，锁定仓库后东侧疏化，确认、撤销、保存重开均为整片',settings,async t=>{
 const {call,rpc,before,unchanged}=await riverSession(t)
 const {revision}=before
 const {tools}=await rpc('tools/list')
 assert.equal(tools.length,42)
 for(const name of ['interpret_district','replan_district'])
  assert.equal(tools.find(o=>o.name===name).annotations.readOnlyHint,true)
 const prompt=riverPrompt,base={area:riverArea}
 for(const input of [{prompt},{prompt,base,reply:'{"operations":[{"type":"road.add"}]}'}]){
  const missing=await call('interpret_district',{revision,...input})
  assert.ok(missing.questions.length&&!missing.spec)
 }
 const parsed=await call('interpret_district',{revision,prompt,base})
 assert.deepEqual(parsed.questions,[])
 assert.equal(parsed.spec.styles.warehouse.id,'industrial-90s')
 const p=await call('plan_district',{revision,...parsed.spec})
 assert.ok(p.ready&&p.connected)
 assert.equal(p.access.passed,33)
 assert.equal(p.batches.length,2)
 assert.deepEqual(p.batches.map(b=>b.ids.length),[32,12])
 const id={revision,districtId:p.districtId}
 const warehouses=p.lots.filter(l=>l.use==='warehouse')
 assert.equal(warehouses.length,18)
 const request=await call('interpret_district',{...id,prompt:'只把东侧住宅改得更疏'})
 assert.equal(request.edit.gap,8)
 assert.deepEqual(request.edit.uses,['residential'])
 const updated=await call('replan_district',{...id,edit:{...request.edit,lockLotIds:warehouses.map(l=>l.id)}})
 assert.ok(updated.ready)
 assert.equal(updated.diff.removed.length,3)
 assert.equal(updated.diff.retained.length,41)
 assert.ok(warehouses.every(l=>updated.diff.retained.includes(l.objectId)))
 assert.equal(updated.access.passed,30)
 assert.deepEqual(updated.placed,{warehouse:18,residential:7,shop:4})
 const apply={revision,districtId:updated.districtId}
 await assert.rejects(call('apply_district',apply),/confirm/)
 await call('cancel_district',id)
 await assert.rejects(call('apply_district',{...id,confirm:true}),/过期/)
 assert.deepEqual(await call('studio_status'),before)
 await unchanged()
 const confirmed=await call('apply_district',{...apply,confirm:true})
 assert.equal(confirmed.added,41)
 assert.equal(confirmed.batches,2)
 const after=await call('studio_status')
 assert.equal(after.undo,before.undo+1)
 const undo=await call('manage_design',{action:'undo',revision:after.revision})
 assert.equal(undo.undo,before.undo)
 assert.equal(undo.objects,before.objects)
 const redo=await call('manage_design',{action:'redo',revision:undo.revision})
 assert.equal(redo.objects,46)
 await unchanged()
 const saved=await call('save_project',{revision:redo.revision,path:'revised.mcs'})
 const opened=await call('open_project',{mode:'open',revision:saved.revision,path:saved.path})
 assert.equal(opened.objects,46)
 assert.equal(opened.zones,before.zones)
})

test('复核途中更改工程风格，旧版本和更新后的版本均不能继续应用旧街区',settings,async t=>{
 const {call,before,unchanged}=await riverSession(t)
 const copy=await call('edit_style',{revision:before.revision,action:'copy',ref:{id:'industrial-90s',revision:1},name:'生产车间'})
 const ref={id:copy.style.id,revision:1},revision=copy.revision
 const p=await call('plan_district',{revision,area:riverArea,styles:{warehouse:ref}})
 assert.ok(p.ready)
 const rename=await call('edit_style',{revision,action:'rename',ref,name:'车间东段'})
 const action={revision,districtId:p.districtId,confirm:true}
 await assert.rejects(call('apply_district',action),/Stale/)
 await assert.rejects(call('apply_district',{...action,revision:rename.revision}),/过期/)
 const after=await call('studio_status')
 assert.equal(after.objects,before.objects)
 assert.equal(after.undo,before.undo+2)
 await unchanged()
})

test('独立服务第二批商铺材料失败时无首批对象、撤销记录、脏标记或磁盘修改',settings,async t=>{
 const {bundle}=await import('./bundle.mjs')
 const {baseBlocks}=bundle("export {baseBlocks} from './src/registry'")
 const {gzipSync,gunzipSync}=require('node:zlib')
 const data=JSON.parse(gunzipSync(await fs.readFile(path.join(__dirname,'../docs/examples/v0.6-site.mcs'))))
 data.catalog={blocks:baseBlocks.filter(b=>b.id!=='minecraft:orange_terracotta'),names:{}}
 const {call,before,unchanged}=await riverSession(t,gzipSync(JSON.stringify(data)))
 const {revision}=before
 const trial=await call('plan_district',{revision,area:riverArea,connections:[{x:-212,y:64,z:0},{x:211,y:64,z:0}],
  counts:{warehouse:18,residential:10,shop:4},zoning:{warehouse:'west',residential:'east',shop:'main'}})
 assert.ok(!trial.ready&&trial.issues.some(i=>i.code==='MATERIAL'&&/第 2 批.*orange_terracotta/.test(i.message)),JSON.stringify(trial.issues))
 assert.deepEqual(trial.batches,[])
 assert.deepEqual(trial.buildings,[])
 assert.ok(trial.roads.every(r=>!r.objectId))
 await assert.rejects(call('apply_district',{revision,districtId:trial.districtId,confirm:true}),/未通过/)
 assert.deepEqual(await call('studio_status'),before)
 await unchanged()
})

test('selecting a child exports the full group, with explicit cropping and no unrelated designs',settings,async t=>{
 const root=await sandbox(t)
 const {call,stop}=await connect(t,root,'--skills','china-millennium')
 const start=await call('studio_status')
 const {ids:[id,front,east],revision}=await call('apply_design',{revision:start.revision,
  template:'china-millennium',origin:{x:0,y:64,z:0}})
 const saved=await call('save_project',{revision,path:'linked.mcs'})
 assert.equal(saved.format,'mc-map-studio-2')
 await stop()
 const {call:again}=await connect(t,root,'--project','linked.mcs')
 let rev=(await again('studio_status')).revision
 const request=async(name,args)=>{
  const out=await again(name,{revision:rev,...args})
  rev=out.revision
  return out
 }
 await request('apply_design',{operations:[{type:'edit',id,set:{floors:3}},
  {type:'structure.add',x:0,y:65,z:1,boxes:[[0,0,0,0,1,0,'minecraft:bricks']]}]})
 const exported=await request('export_design',{format:'schem',id:front,path:'whole.schem'})
 assert.deepEqual(exported.bounds,{minX:-12,maxX:13,minY:64,maxY:81,minZ:-12,maxZ:3})
 const byRoot=await request('export_design',{format:'schem',id,dryRun:true})
 assert.deepEqual(byRoot.bounds,exported.bounds)
 const area={minX:13,maxX:13,minY:79,maxY:79,minZ:-8,maxZ:-8}
 const clipped=await request('export_design',{format:'schem',id,area,path:'clip.schem'})
 assert.deepEqual(clipped.bounds,area)
 assert.ok(clipped.warnings.some(w=>w.includes('裁剪')))
 for(const [path,expected] of [['whole.schem',[26,18,16]],['clip.schem',[1,1,1]]]){
  const asset=await request('import_asset',{kind:'template',path})
  assert.deepEqual([asset.width,asset.height,asset.depth],expected)
 }
 await request('export_design',{format:'world',id:east,path:'single'})
 await request('open_project',{mode:'world',path:'single',discard:true})
 const {blocks}=await again('read_blocks',{layer:'world',points:[[0,65,0],[0,65,1],[-6,79,1],[13,79,-8],[-6,91,2]]})
 assert.match(blocks[0].state,/oak_door/)
 assert.equal(blocks[1].state,'minecraft:air')
 for(const b of blocks.slice(2,4))assert.match(b.state,/smooth_stone_slab/)
 assert.equal(blocks[4].state,'minecraft:air')
})

test('selection preview and inspect are read-only, extra fields and unversioned writes fail closed',settings,async t=>{
 const root=await sandbox(t),{rpc,call}=await connect(t,root)
 const spec=(await rpc('tools/list')).tools.find(tool=>tool.name==='edit_selection')
 assert.equal(spec.annotations.readOnlyHint,false)
 assert.equal(spec.inputSchema.properties.dryRun.default,true)
 const {revision}=await call('studio_status')
 const area={minX:-1,maxX:0,minY:80,maxY:80,minZ:0,maxZ:0}
 const target={x:1,y:80,z:0},state='minecraft:stone'
 const edit=args=>call('edit_selection',{area,...args})
 const inspect=await edit({action:'inspect',dryRun:false})
 assert.equal(inspect.dryRun,true)
 assert.equal(inspect.nonAir,0)
 const preview=await edit({action:'fill',state})
 assert.equal(preview.revision,revision)
 assert.equal(preview.dryRun,true)
 assert.equal(preview.applied,false)
 assert.equal(preview.changed,2)
 assert.deepEqual(preview.ids,[])
 assert(!('items' in preview||'template' in preview))
 for(const args of [{},{action:'inspect',area:undefined},{action:'clear',state},{action:'copy'},{action:'paste',target},
   {action:'clipboard'},{action:'copy',target,template:{}},{action:'inspect',items:[]},
   {action:'copy',target,match:state},{action:'move',target,state},{action:'inspect',includeAir:false},
   {action:'fill',target,state},{action:'fill'},{action:'replace',state},{action:'replace',match:state},
   {action:'clear',area:{...area,maxX:-2}},{action:'move',target:{...target,x:1.5}},
   {action:'fill',state,dryRun:false},{action:'fill',state,dryRun:false,revision:'stale'},
   {action:'fill',state,dryRun:false,revision,force:true},{action:'clear',dryRun:false,revision,mode:'in_place'}])
  await assert.rejects(edit(args))
 const status=await call('studio_status')
 assert.equal(status.revision,revision)
 assert.equal(status.undo,0)
 assert.equal(status.dirty,false)
 assert.equal(status.objects,0)
})

test('MCP selection edits use snapshots for overlapping moves and form one undo step per commit',settings,async t=>{
 const root=await sandbox(t),{call}=await connect(t,root)
 let {revision}=await call('studio_status')
 const row=(minX,maxX)=>({minX,maxX,minY:80,maxY:80,minZ:0,maxZ:0})
 const states=async()=> (await call('read_blocks',{points:[-2,-1,0,1].map(x=>[x,80,0])})).blocks.map(b=>b.state)
 const edit=async args=>{
  const result=await call('edit_selection',{...args,revision,dryRun:false})
  assert(result.applied&&result.ids.length)
  assert.notEqual(result.revision,revision)
  revision=result.revision
  return result
 }
 const stone='minecraft:stone',air='minecraft:air',log='minecraft:oak_log[axis=x]'
 const area=row(-2,0)
 await edit({action:'fill',area,state:stone})
 const move={action:'move',area,target:{x:-1,y:80,z:0}}
 const preview=await call('edit_selection',move)
 assert.deepEqual(preview.destination,row(-1,1))
 assert.deepEqual(await states(),[stone,stone,stone,air])
 await edit(move)
 assert.deepEqual(await states(),[air,stone,stone,stone])
 assert.equal((await call('studio_status')).undo,2)
 await assert.rejects(call('edit_selection',{...move,revision:preview.revision,dryRun:false}),/Stale/)
 revision=(await call('manage_design',{revision,action:'undo'})).revision
 assert.deepEqual(await states(),[stone,stone,stone,air])
 await edit({action:'copy',area:row(0,1),target:{x:-2,y:80,z:0},includeAir:true})
 assert.deepEqual(await states(),[stone,air,stone,air])
 await edit({action:'replace',area,match:stone,state:log})
 assert.deepEqual(await states(),[log,air,log,air])
 await edit({action:'clear',area:row(0,0)})
 assert.deepEqual(await states(),[log,air,air,air])
 const saved=await call('save_project',{revision,path:'selection.mcs'})
 await call('open_project',{revision:saved.revision,mode:'open',path:'selection.mcs'})
 assert.deepEqual(await states(),[log,air,air,air])
})

test('MCP reports missing mod states without exposing NBT and refuses unsafe selection moves',settings,async t=>{
 const root=await sandbox(t),folder=path.join(root,'Modded')
 await fs.mkdir(folder)
 await fs.writeFile(path.join(folder,'level.dat'),metadata('Modded'))
 const section4=section(4,['minecraft:air',{name:'missing:panel',props:{facing:'east'}},'minecraft:chest'],
   i=>i===0?1:i===1?2:0)
 const raw=chunk(0,0,[section4],{entities:[[1,64,0,'minecraft:chest']]})
 const file=await region(path.join(folder,'region'),0,0,[{cx:0,cz:0,raw}])
 const before=await fs.readFile(file)
 const {call}=await connect(t,root,'--world','Modded')
 const area={minX:0,maxX:1,minY:64,maxY:64,minZ:0,maxZ:0}
 const inspect=await call('edit_selection',{action:'inspect',area})
 assert.equal(inspect.nonAir,2)
 assert.equal(inspect.blockEntities,1)
 assert.equal(inspect.unregistered,1)
 assert(inspect.missingIds.includes('missing:panel'))
 assert(inspect.materials.some(m=>m.state==='missing:panel[facing=east]'))
 assert(!JSON.stringify(inspect).includes('private'))
 const edit=args=>call('edit_selection',{dryRun:false,revision:inspect.revision,...args})
 await assert.rejects(edit({action:'move',area:{...area,minX:1},target:{x:3,y:64,z:0}}))
 await assert.rejects(edit({action:'fill',area:{...area,minX:16,maxX:16},state:'minecraft:stone'}))
 assert.equal((await call('studio_status')).revision,inspect.revision)
 assert.deepEqual(await fs.readFile(file),before)
})

async function chunkFixture(root){
 const folder=path.join(root,'Town')
 await fs.mkdir(folder)
 await fs.writeFile(path.join(folder,'level.dat'),metadata('Town'))
 const file=await region(path.join(folder,'region'),-1,0,[-3,-2].map(cx=>({
  cx,cz:3,raw:chunk(cx,3,[section(4,['minecraft:stone'])])
 })))
 return {file,original:await fs.readFile(file)}
}

test('moving a linked selection across negative chunk coordinates edits only the draft and exports a checked patch',settings,async t=>{
 const root=await sandbox(t),{file,original}=await chunkFixture(root)
 const {call}=await connect(t,root,'--world','Town')
 const area={minX:-33,maxX:-32,minY:79,maxY:79,minZ:48,maxZ:48}
 const move={action:'move',area,target:{x:-33,y:80,z:48}}
 const preview=await call('edit_selection',move)
 assert.equal(preview.changed,4)
 const result=await call('edit_selection',{...move,revision:preview.revision,dryRun:false})
 assert(result.applied)
 const points=[[-33,79,48],[-32,79,48],[-33,80,48],[-32,80,48]]
 const states=async layer=>(await call('read_blocks',{points,layer})).blocks.map(b=>b.state)
 const stone='minecraft:stone',air='minecraft:air'
 assert.deepEqual(await states('combined'),[air,air,stone,stone])
 assert.deepEqual(await states('world'),[stone,stone,air,air])
 const patch=await call('export_design',{revision:result.revision,format:'patch',dryRun:true})
 assert.equal(patch.valid,true)
 assert.deepEqual([patch.count,patch.air,patch.chunks],[4,2,2])
 const fileName='moved.json'
 const args={revision:result.revision,format:'patch'}
 for(const crop of [area,preview.destination])for(const choice of [{},{id:result.ids[0]}]){
  const part={...args,...choice,area:crop}
  await assert.rejects(call('export_design',{...part,dryRun:true}),/移动选区.*源区.*目标区/)
  await assert.rejects(call('export_design',{...part,dryRun:false,path:fileName}),/移动选区.*源区.*目标区/)
 }
 await assert.rejects(fs.stat(path.join(root,fileName)),{code:'ENOENT'})
 assert.equal((await call('studio_status')).revision,result.revision)
 const full={...args,area:{...area,maxY:80}}
 assert.equal((await call('export_design',{...full,dryRun:true})).count,4)
 const written=await call('export_design',{...full,dryRun:false,path:fileName})
 assert.deepEqual([written.valid,written.count,written.air],[true,4,2])
 const {changes,palette}=JSON.parse(await fs.readFile(path.join(root,fileName),'utf8'))
 assert.deepEqual(changes.map(([x,y,z,n])=>[x,y,z,palette[n]]).sort(),points.map(p=>[...p,p[1]===79?air:stone]).sort())
 assert.deepEqual(await fs.readFile(file),original)
})

test('chunk editing requires an explicit, unambiguous startup option',()=>{
 const argv=['--workspace',__dirname]
 assert.equal(options(argv).chunkEdits,'copy')
 assert.equal(options([...argv,'--chunk-edits','copy']).chunkEdits,'copy')
 assert.equal(options([...argv,'--chunk-edits','in_place']).chunkEdits,'in_place')
 for(const extra of [[],['true'],['in-place'],['copy','--chunk-edits','in_place']])
  assert.throws(()=>options([...argv,'--chunk-edits',...extra]),/--chunk-edits/)
})

test('chunk tools enforce selection boundaries, preview, workspace isolation and startup permissions',settings,async t=>{
 const root=await sandbox(t),{file,original}=await chunkFixture(root)
 const {rpc,call,stop}=await connect(t,root)
 const tools=(await rpc('tools/list')).tools
 assert.equal(tools.find(x=>x.name==='inspect_chunks').annotations.readOnlyHint,true)
 assert.equal(tools.find(x=>x.name==='delete_chunks').annotations.destructiveHint,true)
 const initial=await call('studio_status')
 assert.equal(initial.chunkEdits,'copy')
 const chunks=[[-3,3]]
 await assert.rejects(call('inspect_chunks',{chunks}),/linked world/)
 const {revision}=await call('open_project',{mode:'world',path:'Town',revision:initial.revision})
 const rect={minCx:-3,maxCx:-2,minCz:3,maxCz:3}
 for(const args of [{},{chunks,rect},{chunks:[]},{chunks:[[1]]},{chunks:[[1,2,3]]},{chunks:[[1.5,2]]},
  {chunks:[[-1875000,0]]},{chunks:[[0,1874999]]},{chunks,action:'delete'},{chunks,mode:'overwrite'},
  {chunks,parent:'../escape'},{rect:{...rect,minCx:0}},{rect:{...rect,maxCx:65533}},
  {chunks:Array.from({length:257},(_,i)=>[32*i,0])}])
  await assert.rejects(call('inspect_chunks',args))
 const live=await call('inspect_chunks',{chunks,mode:'in_place'})
 assert(live.confirm)
 const request={chunks,mode:'in_place',revision,confirm:live.confirm}
 await assert.rejects(call('delete_chunks',request),/--chunk-edits in_place/)
 const preview=await call('inspect_chunks',{chunks,mode:'copy'})
 assert(preview.confirm)
 const copy={...request,mode:'copy',confirm:preview.confirm}
 for(const parent of ['Town','Town/region','Town/level.dat','missing','../escape',root])
  await assert.rejects(call('delete_chunks',{...copy,parent}))
 await assert.rejects(call('delete_chunks',{...copy,confirm:undefined}))
 await assert.rejects(call('delete_chunks',{...copy,confirm:'wrong'}))
 await assert.rejects(call('delete_chunks',{...copy,confirm:live.confirm}))
 await assert.rejects(call('delete_chunks',{...copy,chunks:[[-2,3]]}))
 await assert.rejects(call('delete_chunks',{...copy,mode:undefined}))
 await assert.rejects(call('delete_chunks',{...copy,chunkEdits:'in_place'}))
 assert.deepEqual(await fs.readdir(root),['Town'])
 assert.deepEqual(await fs.readFile(file),original)
 await stop()
})

test('opted-in chunk deletion backs up the fixture and invalidates cached terrain and plans',settings,async t=>{
 const root=await sandbox(t)
 await chunkFixture(root)
 const {call,stop}=await connect(t,root,'--world','Town','--chunk-edits','in_place')
 const start=await call('studio_status')
 assert.equal(start.chunkEdits,'in_place')
 const {revision}=await call('apply_design',{revision:start.revision,operations:[shop]})
 const {planId}=await call('validate_design',{revision,operations:[road]})
 assert(planId)
 const point={points:[[-48,64,48]],layer:'world'}
 assert.equal((await call('read_blocks',point)).blocks[0].source,'world')
 assert((await call('studio_status')).world.cache.cached>0)
 const selection={chunks:[[-3,3]],mode:'in_place'}
 const {confirm}=await call('inspect_chunks',selection)
 assert(confirm)
 let result
 try{result=await call('delete_chunks',{revision,confirm,...selection})}
 catch(e){
  if(!/原地操作需要本机 JDK 17/.test(e.message))throw e
  await stop()
  return t.skip('JDK 17 unavailable')
 }
 assert.equal(result.deleted,1)
 assert.equal(result.backup,path.basename(result.backup))
 assert((await fs.stat(path.join(root,result.backup))).isDirectory())
 assert.notEqual(result.revision,revision)
 const state=await call('studio_status')
 assert.equal(state.revision,result.revision)
 assert.equal(state.objects,1)
 assert.equal(state.undo,0)
 assert.equal(state.world.cache.cached,0)
 await assert.rejects(call('apply_design',{revision:state.revision,planId}),/Plan expired/)
 await assert.rejects(call('delete_chunks',{revision,confirm,...selection}),/Stale/)
 assert.equal((await call('inspect_chunks',{chunks:selection.chunks})).present,0)
 await stop()
})

test('MCP deletes whole chunks only from a new copy, skips protected columns and leaves the source linked',settings,async t=>{
 const root=await sandbox(t),{file,original}=await chunkFixture(root)
 const {call,stop}=await connect(t,root,'--world','Town')
 const rect={minCx:-4,maxCx:-2,minCz:3,maxCz:3}
 const scan=await call('inspect_chunks',{rect})
 assert.equal(scan.selected,3)
 assert.equal(scan.present,2)
 assert.equal(scan.confirm,undefined)
 assert.equal((await call('studio_status')).world.cache.decoded,0)
 const {revision}=await call('manage_design',{revision:scan.revision,action:'protect',
  area:{minX:-32,maxX:-32,minZ:48,maxZ:48,minY:10,maxY:10}})
 const parent='副本'
 await fs.mkdir(path.join(root,parent))
 const preview=await call('inspect_chunks',{rect,mode:'copy'})
 assert.equal(preview.revision,revision)
 assert.equal(preview.protected,1)
 assert.equal(preview.affected,1)
 assert(preview.confirm)
 const request={revision,rect,mode:'copy',confirm:preview.confirm,parent}
 await assert.rejects(call('delete_chunks',{...request,revision:scan.revision}),/Stale/)
 const result=await call('delete_chunks',request)
 assert.equal(result.revision,revision)
 assert.equal(result.parent,parent)
 assert.equal(result.output,path.basename(result.output))
 assert(!JSON.stringify(result).includes(root.replaceAll('\\','\\\\')))
 assert.deepEqual(await fs.readFile(file),original)
 assert.equal((await call('inspect_chunks',{rect})).present,2)
 const copy=await call('open_project',{revision,mode:'world',path:parent+'/'+result.output,discard:true})
 assert.equal(copy.world.name,'Town')
 assert.equal((await call('inspect_chunks',{chunks:[[-3,3]]})).present,0)
 assert.equal((await call('inspect_chunks',{chunks:[[-2,3]]})).present,1)
 await stop()
})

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
 await assert.rejects(call('export_design',{revision,format:'patch',spawn:{x:0,z:0},dryRun:true}),/出生位置/)
 await assert.rejects(call('export_design',{revision,format:'world',spawn:{x:-30_000_000,z:0},dryRun:true}))
 const entry=await call('export_design',{revision,format:'world',spawn:{x:0,z:2},dryRun:true})
 assert.deepEqual(entry.spawn,{x:0,y:65,z:2})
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
test('T1–T5 · stdio 预览、剖面、撤销、另存副本和旧工程保护',settings,async t=>{
 const root=await sandbox(t),{call}=await connect(t,root)
 const examples=path.join(__dirname,'../docs/examples')
 for(const f of ['site.mcs','heightmap.png','wet.png','recipe.json'])
  await fs.copyFile(path.join(examples,'v0.7-'+f),path.join(root,f))
 const {unpackTerrainWorld}=await import('../tools/nature-example.mjs')
 await unpackTerrainWorld(path.join(examples,'v0.7-source.zip'),'MCarcher-Valley',path.join(root,'world'))
 const source=await fs.readFile(path.join(root,'site.mcs'))
 const {revision:rev}=await call('studio_status')
 const {revision}=await call('open_project',{mode:'open',path:'site.mcs',revision:rev})
 const area={minX:-32,maxX:31,minZ:-24,maxZ:23,minY:52,maxY:79}
 const request={revision,area,spec:{kind:'heightmap',field:{min:0,max:255,sampling:'nearest'},baseY:52,waterY:63},
  heightPath:'heightmap.png',recipePath:'recipe.json',maskPaths:{wet:'wet.png'}}
 const prior=await call('studio_status')
 const trial=await call('preview_terrain',request)
 assert.equal(trial.ready,true)
 assert.equal(trial.stats.columns,3072)
 assert.deepEqual(await call('studio_status'),prior)
 const ref={revision,terrainId:trial.terrainId}
 const inspected=await call('inspect_terrain',{...ref,inspect:{kind:'column',at:{x:0,z:0}}})
 assert.equal(inspected.column.water,63)
 assert.ok(inspected.column.runs.some(t=>t.state==='minecraft:clay'))
 await assert.rejects(call('apply_terrain',ref),/confirm/)
 await call('cancel_terrain',ref)
 await assert.rejects(call('apply_terrain',{...ref,confirm:true}),/过期/)
 assert.deepEqual(await call('studio_status'),prior)
 const {terrainId}=await call('preview_terrain',request)
 await fs.unlink(path.join(root,'heightmap.png'))
 const applied=await call('apply_terrain',{terrainId,revision,confirm:true})
 assert.equal((await call('studio_status')).undo,1)
 await assert.rejects(call('save_project',{revision:applied.revision}),/新文件名/)
 const save=await call('save_project',{revision:applied.revision,path:'v3.mcs'})
 assert.equal(save.format,'mc-map-studio-3')
 assert.deepEqual(await fs.readFile(path.join(root,'site.mcs')),source)
 const beforeUndo=await call('studio_status')
 const undo=await call('manage_design',{action:'undo',revision:save.revision})
 assert.equal((await call('studio_status')).objects,0)
 await call('manage_design',{action:'redo',revision:undo.revision})
 const afterRedo=await call('studio_status')
 assert.equal(afterRedo.dirty,beforeUndo.dirty)
 const linked=await call('open_project',{mode:'world',revision:afterRedo.revision,path:'world'})
 const copy=await call('preview_terrain',{revision:linked.revision,area,
  spec:{kind:'snapshot',bounds:area,lossless:true,copyBiomes:true},independent:true})
 assert(copy.ready)
 const detached=await call('save_project',{revision:copy.revision,terrainId:copy.terrainId,confirm:true,path:'detached.mcs'})
 assert.equal(detached.revision,linked.revision)
 assert.equal((await call('studio_status')).objects,0)
 const offline=await call('open_project',{revision:detached.revision,mode:'open',path:'detached.mcs'})
 assert.equal(offline.world,null)
 assert.equal(offline.objects,1)
 const layers=await call('inspect_terrain',{revision:offline.revision,area,inspect:{kind:'section',start:{x:-6,z:0},end:{x:6,z:0}}})
 assert.equal(layers.columns,13)
 assert(layers.runs.some(r=>r.state==='minecraft:water[level=0]'))
})

test('linked oversize patch dry-run splits 524288 cells and requires a reviewed new bundle folder',{timeout:120000},async t=>{
 const root=await sandbox(t)
 const {splitWorld}=await import('./fixtures/split-world.mjs')
 const {file,original}=await splitWorld(root)
 const {call}=await connect(t,root,'--project','split.mcs')
 const {revision}=await call('studio_status')
 const dry=await call('export_design',{revision,format:'patch',dryRun:true})
 assert.equal(dry.valid,true)
 assert.equal(dry.format,'bundle')
 assert.equal(dry.count,524288)
 assert.deepEqual(dry.apply,['mcarcher-001.json','mcarcher-002.json'])
 assert.deepEqual(dry.undo,[...dry.apply].reverse())
 assert.equal((await call('studio_status')).revision,revision)
 const written=await call('export_design',{revision,format:'bundle',path:'out'})
 assert.equal(written.saveRequired,true)
 assert.equal(written.count,524288)
 let n=0
 for(const name of dry.apply){
  const part=JSON.parse(await fs.readFile(path.join(root,'out',name),'utf8'))
  assert.equal(part.format,'mc-map-patch-1')
  assert(part.changes.length<=500000)
  n+=part.changes.length
 }
 assert.equal(n,524288)
 const instructions=await fs.readFile(path.join(root,'out','施工与回退顺序.txt'),'utf8')
 assert.match(instructions,/施工顺序[\s\S]*mcarcher-001[\s\S]*mcarcher-002[\s\S]*回退顺序[\s\S]*mcarcher-002[\s\S]*mcarcher-001/)
 assert.deepEqual(await fs.readFile(file),original)
 assert.equal((await call('studio_status')).pendingPatches,2)
 const save=await call('save_project',{revision:written.revision,path:'out.mcs'})
 const open=await call('open_project',{revision:save.revision,mode:'open',path:'out.mcs'})
 assert.equal(open.pendingPatches,2)
})

test('linked bundle refuses stale originals, missing dry run and existing directories',settings,async t=>{
 const root=await sandbox(t),{file}=await chunkFixture(root)
 const {call}=await connect(t,root,'--world','Town')
 const area={minX:-33,maxX:-32,minY:79,maxY:79,minZ:48,maxZ:48}
 const start=await call('studio_status')
 const {revision}=await call('edit_selection',{revision:start.revision,area,action:'fill',state:'minecraft:granite',dryRun:false})
 const args={revision,format:'bundle'},dest={...args,path:'batch'}
 assert.equal((await call('export_design',dest)).previewRequired,true)
 const trial=await call('export_design',{...args,dryRun:true})
 assert.equal(trial.count,2)
 await region(path.dirname(file),-1,0,[-3,-2].map(cx=>({
  cx,cz:3,raw:chunk(cx,3,[section(4,[cx===-3?'minecraft:dirt':'minecraft:stone'])])
 })))
 const changed=await fs.readFile(file)
 const late=await call('export_design',dest)
 assert.equal(late.previewStale,true)
 await assert.rejects(fs.stat(path.join(root,'batch')),{code:'ENOENT'})
 await call('export_design',{...args,dryRun:true})
 await fs.mkdir(path.join(root,'batch'))
 await assert.rejects(call('export_design',dest),/exists/)
 assert.deepEqual(await fs.readdir(path.join(root,'batch')),[])
 assert.equal((await call('studio_status')).revision,revision)
 assert.deepEqual(await fs.readFile(file),changed)
})
