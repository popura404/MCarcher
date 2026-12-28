import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFile,readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {isDeepStrictEqual} from 'node:util'
import {openWorld,biomeAt,blockAt} from '../world/index.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {createFlatWorld} from '../world/new-world.cjs'
import {bundle} from './bundle.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {at,box} from './fixtures/nature.mjs'
import {unpackTerrainWorld,verifyTerrainWorld} from '../tools/nature-example.mjs'
import {exportExampleWorld} from '../tools/example-world.mjs'
import {mixedRequests} from '../tools/mixed-example.mjs'
import {readHeight} from '../world/height.cjs'

const {fresh,parseProject,serialize,initialView,createGrid,previewNature,acceptNature,parseRecipe,
 compile,compileWorld,unpackHistory,verifyHistory,indexHistory,restorePreview,createSession,keepZone,
 archiveDelta,archiveSnapshot,exercise,presets,proposal}=bundle(`
 export {fresh,parseProject,serialize,initialView} from './src/model'
 export {createGrid} from './src/terrain/grid'
 export {previewNature,acceptNature} from './src/terrain/plan'
 export {parseRecipe} from './src/terrain/recipes'
 export {compile,compileWorld} from './src/compile-worker'
 export {unpackHistory} from './src/world-batches'
 export {verifyHistory} from './src/verify'
 export {indexHistory,restorePreview} from './src/baseline'
 export {keepZone} from './src/conflicts'
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {presets} from './src/skill-presets'
 export {exercise} from './src/skills'
 export {proposal} from './src/planner'
 export {createSession} from './mcp/session'`)

const plain='minecraft:plains',river='minecraft:river',forest='minecraft:forest'
const grass='minecraft:grass_block[snowy=false]',clay='minecraft:clay',stone='minecraft:stone'
const area=box(0,7,0,7,64,71)
const biome={kind:'biome',mode:'column',id:river,required:true}
const paint={kind:'brush',mode:'paint',material:[{state:clay,weight:1}],path:[at(3,3)],shape:'square',radius:8,hardness:1}
const historyCount=history=>history.reduce((a,h)=>a+h.changes.length+(h.biomes?.changes.length??0),0)
const serialized=p=>serialize(p,p.view??initialView())
const readPacket=data=>JSON.parse(gunzipSync(data))
const artifact=suffix=>new URL('../docs/examples/v0.7-mixed'+suffix,import.meta.url)
const quad=(x,y,z)=>[x>>2,y>>2,z>>2].join()
async function temp(t){
 const tmp=await temporary()
 t.after(()=>tmp.cleanup())
 return tmp.dir
}

/** Use one actual 1.20.1 world as the read target. Every simulated game
 * save is a separately created complete world in the same disposable test
 * directory. Only its generated 0,0 region is copied into that target. */
async function fixture(t){
 const tmp=await temporary(),root=tmp.dir
 let world,session
 t.after(async()=>{
  try{await session?.close();await world?.close()}
  finally{await tmp.cleanup()}
 })
 const blocks=new Map(),biomes=new Map()
 const level='Native-Terrain'
 const region=dir=>join(dir,'region','r.0.0.mca')
 let serial=0
 async function generate(){
  const palette=[...new Set([stone,...blocks.values()])]
  const biomePalette=[...new Set([forest,...biomes.values()])]
  const rows=(map,table)=>[...map].map(([key,s])=>[...key.split(',').map(Number),table.indexOf(s),-1])
  const patch={format:'mc-map-patch-2',dimension:'minecraft:overworld',dataVersion:3465,palette,biomePalette,
   changes:[[15,60,15,0,-1],...rows(blocks,palette)],biomeChanges:[[3,16,3,0,-1],...rows(biomes,biomePalette)]}
  const folder=serial?'stage-'+serial:level
  serial++
  return createFlatWorld({parent:root,folder,name:level,ground:64,spawn:{x:12,z:12},spawnRadius:0,patch})
 }
 const basis=await generate()
 world=await openWorld(basis.path)
 session=await createSession({root,world:level,enabled:[]})
 const signal=new AbortController().signal
 let {revision}=await session.call('studio_status',{},signal)
 async function call(name,a={}){
  const result=await session.call(name,{revision,...a},signal)
  revision=result.revision
  return result
 }
 const read=(coords,detail=true)=>world.getChunks(coords,detail)
 const project={...fresh(level),world:{path:level,name:level,dimension:world.info.dimension,dataVersion:3465}}
 const patch=(p,options={},reader=read)=>compile({op:'patch',name:p.name,items:p.objects.filter(o=>!o.hidden),
  zones:p.zones,old:p.patches,world:world.info,hidden:p.objects.filter(o=>o.hidden).map(o=>o.id),...options},reader)
 async function replace(){
  const stage=await generate()
  await copyFile(region(stage.path),region(basis.path))
  await world.invalidate()
 }
 async function simulate(packet){
  const c=await world.getChunk(0,0,true)
  assert.equal(packet.dataVersion,3465)
  assert.equal(packet.dimension,world.info.dimension)
  for(const [x,y,z,next,expected] of packet.changes){
   assert.equal(blockAt(c,x,y,z),packet.palette[expected])
   blocks.set([x,y,z].join(),packet.palette[next])
  }
  for(const [x,y,z,next,expected] of packet.biomeChanges??[]){
   assert.equal(biomeAt(c,x*4,y*4,z*4),packet.biomePalette[expected])
   biomes.set([x,y,z].join(),packet.biomePalette[next])
  }
  await replace()
 }
 async function layer(p,spec,scope=area){
  const ctx=planningContext({project:p,world:world.info,readChunks:read})
  const c=await previewNature(ctx,{area:scope,spec})
  assert.ok(c.ready,JSON.stringify(c.stats.problems))
  return acceptNature(ctx,structuredClone(c))
 }
 const sourceBytes=()=>readFile(region(basis.path))
 return {root,world,sourceBytes,read,project,layer,call,patch,blocks,biomes,replace,simulate}
}

test('T11 · 关联世界纯群系预检、重复施工、标记已应用及删除恢复全部原值',async t=>{
 const f=await fixture(t)
 const before=await f.sourceBytes()
 const next=await f.layer(f.project,biome)
 const packet=await f.patch(next)
 assert.equal(packet.count,8)
 assert.equal(packet.biomeCount,8)
 assert.equal(packet.chunks,1)
 assert.deepEqual(packet.problems,[])
 const data=JSON.parse(packet.text)
 assert.equal(data.format,'mc-map-patch-2')
 assert.deepEqual(data.changes,[])
 assert.deepEqual(data.palette,[])
 assert.deepEqual(data.biomePalette,[river,plain])
 assert.equal(data.biomeChanges.length,8)
 for(const [qx,qy,qz,n,b] of data.biomeChanges){
  assert.ok(qx>=0&&qx<=1&&qz>=0&&qz<=1&&qy>=16&&qy<=17)
  assert.deepEqual([n,b],[0,1])
 }
 const staged=parseProject(serialized({...next,patches:packet.history}))
 assert.equal(staged.format,'mc-map-studio-3')
 const pending=await verifyHistory(staged.patches,f.read)
 assert.equal(pending.waiting,8)
 assert.equal(pending.applied+pending.different+pending.unavailable,0)
 assert.equal(pending.patches[0].status,'pending')
 assert.equal((await f.patch(staged)).text,packet.text)
 assert.deepEqual(await f.sourceBytes(),before)
 await f.simulate(data)
 const done=await verifyHistory(staged.patches,f.read)
 assert.equal(done.applied,8)
 assert.equal(done.waiting+done.different+done.unavailable,0)
 assert.equal(done.patches[0].status,'applied')
 assert.equal(staged.patches[0].status,'pending')
 const applied={...staged,patches:done.patches}
 await assert.rejects(f.patch(applied),/无需重复施工/)
 await assert.rejects(f.patch({...applied,objects:[{...applied.objects[0],hidden:true}]}),/没有可施工/)
 const removal={...applied,objects:[]}
 const restore=await f.patch(removal)
 assert.equal(restore.restored,8)
 assert.equal(restore.biomeCount,8)
 assert.equal(parseProject(serialized(removal)).format,'mc-map-studio-3')
 await f.simulate(JSON.parse(restore.text))
 const verified=await verifyHistory(restore.history,f.read)
 assert.equal(verified.applied,8)
 const c=await f.world.getChunk(0,0,true)
 assert.equal(biomeAt(c,0,64,0),plain)
 assert.equal(biomeAt(c,12,64,12),forest)
 assert.equal(blockAt(c,0,64,0),grass)
})

test('T11 · 混合预检分别统计方块与群系，局部恢复只改完整采样单元，保护和隐藏保留施工历史',async t=>{
 const f=await fixture(t)
 const painted=await f.layer(f.project,paint)
 const blocksOnly=await f.patch(painted)
 assert.equal(JSON.parse(blocksOnly.text).format,'mc-map-patch-1')
 assert.equal(blocksOnly.count,64)
 assert.equal(blocksOnly.biomeCount,0)
 const mixed=await f.layer(painted,biome)
 const batch=await f.patch(mixed)
 const data=JSON.parse(batch.text)
 assert.equal(data.format,'mc-map-patch-2')
 assert.equal(data.changes.length,64)
 assert.equal(data.biomeChanges.length,8)
 assert.equal(batch.count,72)
 assert.equal(batch.replace,64)
 assert.equal(batch.history.length,1)
 const h=batch.history[0]
 assert.equal(h.changes.length,64)
 assert.equal(h.biomes.changes.length,8)
 assert.equal(h.ids.length,2)
 for(const row of h.changes)assert.equal(h.ids[row[6]],painted.objects[0].id)
 for(const row of h.biomes.changes)assert.equal(h.ids[row[6]],mixed.objects[1].id)
 const guard={name:'中间一格',id:'guard',...box(1,1,1,1,64,64)}
 const scoped=await f.patch({...mixed,zones:[guard]},{area:box(0,5,0,7,64,69)})
 // 48 blocks minus the protected cell. Only two entire 4³ cells fit,
 // one of which contains the same protected block.
 assert.equal(scoped.count,48)
 assert.equal(scoped.biomeCount,1)
 assert.equal(scoped.skipped,2)
 assert.deepEqual(JSON.parse(scoped.text).biomeChanges,[[0,16,1,0,1]])
 await f.simulate(data)
 const done=await verifyHistory(batch.history,f.read)
 assert.equal(done.applied,72)
 const applied={...mixed,patches:done.patches}
 const removing={...applied,objects:[],zones:[guard]}
 const narrow=await f.patch(removing,{area:box(0,5,0,7,64,69)})
 assert.equal(narrow.restored,48)
 assert.equal(narrow.biomeCount,1)
 assert.equal(historyCount(narrow.history),72)
 const pending=narrow.history.filter(h=>h.status==='pending')
 const retained=narrow.history.filter(h=>h.status==='applied')
 assert.equal(historyCount(pending),48)
 assert.equal(historyCount(retained),24)
 assert.equal(retained.reduce((n,h)=>n+(h.biomes?.changes.length??0),0),7)
 const hidden=await f.patch({...applied,objects:[{...applied.objects[1],hidden:true}]})
 assert.equal(hidden.restored,64)
 assert.equal(hidden.biomeCount,0)
 assert.equal(JSON.parse(hidden.text).format,'mc-map-patch-1')
 assert.equal(historyCount(hidden.history),72)
 const restore=JSON.parse(narrow.text)
 await f.simulate(restore)
 const verified=await verifyHistory(narrow.history,f.read)
 assert.equal(verified.applied,72)
 assert.equal(verified.different,0)
 const c=await f.world.getChunk(0,0,true)
 assert.equal(blockAt(c,1,64,1),clay)
 assert.equal(blockAt(c,2,64,1),grass)
 assert.equal(blockAt(c,6,64,1),clay)
 assert.equal(biomeAt(c,1,64,2),river)
 assert.equal(biomeAt(c,1,64,5),plain)
 assert.equal(biomeAt(c,4,64,5),river)
 const finish=await f.patch({...removing,zones:[],patches:verified.patches})
 assert.equal(finish.count,24)
 assert.equal(finish.restored,24)
 assert.equal(finish.biomeCount,7)
 await f.simulate(JSON.parse(finish.text))
 assert.equal((await verifyHistory(finish.history,f.read)).different,0)
})

test('T11 · 后图层接管的群系格不得被单层导出覆盖，隐藏后解除接管',async t=>{
 const f=await fixture(t)
 const riverOnly=await f.layer(f.project,biome)
 const mixed=await f.layer(riverOnly,{...biome,id:forest},box(0,3,0,3,64,67))
 const first={items:[mixed.objects[0]],scene:mixed.objects,single:true}
 const selective=await f.patch(mixed,first)
 assert.equal(selective.count,7)
 assert.equal(selective.deferred,1)
 assert.ok(JSON.parse(selective.text).biomeChanges.every(([x,y,z])=>x||z||y!==16))
 const restored=await f.patch(mixed,{...first,scene:[mixed.objects[0],{...mixed.objects[1],hidden:true}]})
 assert.equal(restored.count,8)
 assert.equal(restored.deferred,0)
 const all=await f.patch(mixed)
 const data=JSON.parse(all.text)
 assert.equal(all.count,8)
 for(const [x,y,z,next] of data.biomeChanges)
  assert.equal(data.biomePalette[next],x||z||y!==16?river:forest)
 await f.simulate(data)
 const done=await verifyHistory(all.history,f.read)
 const applied={...mixed,patches:done.patches}
 await assert.rejects(f.patch(applied,first),/无需重复施工/)
 const removeTop=await f.patch({...riverOnly,patches:done.patches})
 assert.equal(removeTop.count,1)
 const row=JSON.parse(removeTop.text)
 assert.deepEqual(row.biomePalette,[river,forest])
 assert.equal(removeTop.history[0].biomes.changes.length,8)
 await f.simulate(row)
 const verified=await verifyHistory(removeTop.history,f.read)
 const bare=await f.patch({...riverOnly,objects:[],patches:verified.patches})
 assert.equal(bare.count,8)
 assert.deepEqual(JSON.parse(bare.text).biomePalette,[plain,river])
})

test('T11 · 已施工后同一坐标的地层与群系分别冲突；还原预览保留玩家改动和受保护单元',async t=>{
 const f=await fixture(t)
 const p=await f.layer(await f.layer(f.project,paint),biome)
 const result=await f.patch(p)
 await f.simulate(JSON.parse(result.text))
 const {patches}=await verifyHistory(result.history,f.read)
 const applied={...p,patches}
 const source=await f.world.getChunk(0,0,true)
 const rows=indexHistory(patches).get('0,0')
 const copy=structuredClone(source)
 restorePreview(copy,rows,new Set(),[],-64)
 assert.equal(blockAt(copy,0,64,0),grass)
 assert.equal(biomeAt(copy,0,64,0),plain)
 assert.equal(blockAt(source,0,64,0),clay)
 assert.equal(biomeAt(source,0,64,0),river)
 const hidden=structuredClone(source)
 restorePreview(hidden,rows,new Set([p.objects[1].id]),[],-64)
 assert.equal(blockAt(hidden,0,64,0),grass)
 assert.equal(biomeAt(hidden,0,64,0),river)
 f.blocks.set('0,64,0',stone)
 f.biomes.set('0,16,0',forest)
 await f.replace()
 const changed=await f.world.getChunk(0,0,true)
 const changedPreview=structuredClone(changed)
 restorePreview(changedPreview,rows,new Set(),[{id:'keep',name:'保留',...box(6,6,6,6,64,64)}],-64)
 assert.equal(blockAt(changedPreview,0,64,0),stone)
 assert.equal(blockAt(changedPreview,6,64,6),clay)
 assert.equal(blockAt(changedPreview,5,64,5),grass)
 assert.equal(biomeAt(changedPreview,0,64,0),forest)
 assert.equal(biomeAt(changedPreview,4,64,4),river)
 assert.equal(biomeAt(changedPreview,0,64,4),plain)
 const verify=await verifyHistory(patches,f.read)
 assert.equal(verify.applied,70)
 assert.equal(verify.different,2)
 assert.equal(verify.examples.find(p=>p.biome).actual,forest)
 const inspected=await f.patch(applied,{inspect:true})
 assert.equal(inspected.conflicts.count,2)
 assert.equal(inspected.text,undefined)
 const cell=inspected.conflicts.rows.find(p=>p.biome)
 assert.deepEqual(cell,{x:0,y:64,z:0,kind:'changed',actual:forest,next:river,previous:river,biome:true})
 const {name,id,...protectedCell}=keepZone(cell)
 assert.ok(name&&id)
 assert.deepEqual(protectedCell,box(0,3,0,3,64,67))
 const blockApproval=await f.patch(applied,{inspect:true,confirmed:{'0,64,0':stone}})
 assert.equal(blockApproval.conflicts.count,1)
 assert.deepEqual(blockApproval.conflicts.rows,[cell])
 await assert.rejects(f.patch(applied),/外部修改/)
 await assert.rejects(f.patch({...applied,objects:[]}),/外部修改/)
 const missing=await verifyHistory(patches,async coords=>coords.map(()=>null))
 assert.equal(missing.unavailable,72)
 const partial=await verifyHistory(patches,async coords=>coords.map(()=>({...changed,partial:true})))
 assert.equal(partial.unavailable,72)
 await assert.rejects(f.patch(applied,{},async()=>[null]),/未完整生成/)
 await assert.rejects(f.patch(applied,{},async()=>[{...changed,biomes:undefined}]),/缺少原存档群系/)
})

test('T11 · 混合施工被中断后只补剩余格，确认过的格若被外部回改则再次拦截',async t=>{
 const f=await fixture(t)
 const p=await f.layer(await f.layer(f.project,paint),biome)
 const result=await f.patch(p)
 const packet=JSON.parse(result.text)
 await f.simulate({...packet,changes:packet.changes.slice(0,31),biomeChanges:packet.biomeChanges.slice(0,3)})
 const partial=await verifyHistory(result.history,f.read)
 assert.deepEqual([partial.applied,partial.waiting,partial.different],[34,38,0])
 assert.equal(partial.patches[0].status,'pending')
 const pending={...p,patches:partial.patches}
 const resume=await f.patch(pending)
 assert.equal(resume.count,38)
 assert.equal(resume.biomeCount,5)
 assert.equal(historyCount(resume.history),72)
 const [x,y,z]=packet.biomeChanges[0]
 f.biomes.set([x,y,z].join(),plain)
 await f.replace()
 const diverged=await verifyHistory(partial.patches,f.read)
 assert.equal(diverged.different,1)
 assert.equal(diverged.examples[0].biome,true)
 assert.deepEqual((await f.patch(pending,{inspect:true})).conflicts.rows[0],
  {x:x*4,y:y*4,z:z*4,kind:'changed',actual:plain,next:river,previous:river,biome:true})
 f.biomes.set([x,y,z].join(),river)
 await f.replace()
 await f.simulate(JSON.parse(resume.text))
 const done=await verifyHistory(resume.history,f.read)
 assert.equal(done.applied,72)
 assert.equal(done.patches[0].status,'applied')
})

test('T11 · 独立 MCP 真实预览与一次撤销，源群系变化使确认或施工预检失效，禁止写文件与改变历史',async t=>{
 const f=await fixture(t),{call}=f
 const status=async()=>{
  const {world,...summary}=await call('studio_status')
  return summary
 }
 const approve=c=>call('apply_terrain',{terrainId:c.terrainId,confirm:true})
 const preview=spec=>call('preview_terrain',{area,spec})
 const exportPatch=options=>call('export_design',{format:'patch',...options})
 const original=await f.sourceBytes()
 const start=await status()
 const stale=await preview(biome)
 assert.ok(stale.ready)
 assert.equal(stale.revision,start.revision)
 f.biomes.set(quad(4,68,4),forest)
 await f.replace()
 await assert.rejects(approve(stale),/底图区块.*已变化/)
 assert.deepEqual(await status(),start)
 const cancelled=await preview(biome)
 assert.ok((await call('cancel_terrain',{terrainId:cancelled.terrainId})).cancelled)
 await assert.rejects(approve(cancelled),/已取消/)
 assert.deepEqual(await status(),start)
 f.biomes.clear()
 await f.replace()
 const restored=await f.sourceBytes()
 const b=await preview(biome)
 assert.equal(b.stats.biomes,8)
 await assert.rejects(call('apply_terrain',{terrainId:b.terrainId}),/confirm/)
 const done=await approve(b)
 assert.equal(done.biomes,8)
 assert.equal(done.changed,0)
 assert.equal((await status()).undo,1)
 const pure=await exportPatch({dryRun:true})
 assert.deepEqual([pure.valid,pure.count,pure.biomeCount],[true,8,8])
 const paintProposal=await preview(paint)
 const action=await approve(paintProposal)
 assert.equal(action.changed,64)
 assert.equal((await status()).undo,2)
 const first=await exportPatch({dryRun:true})
 assert.deepEqual([first.valid,first.count,first.biomeCount],[true,72,8])
 await call('manage_design',{action:'undo'})
 assert.equal((await status()).redo,1)
 assert.equal((await exportPatch({dryRun:true})).count,8)
 await call('manage_design',{action:'redo'})
 assert.equal((await status()).redo,0)
 assert.equal((await exportPatch({dryRun:true})).count,72)
 assert.deepEqual(await f.sourceBytes(),restored)
 assert.equal(original.length,restored.length)
 await call('save_project',{path:'draft.mcs'})
 await call('open_project',{mode:'open',path:'draft.mcs'})
 const baseline=await status()
 assert.equal(baseline.objects,2)
 assert.equal(baseline.format,'mc-map-studio-3')
 assert.equal((await exportPatch({dryRun:true})).count,72)
 const files=await readdir(f.root)
 f.biomes.set(quad(4,68,4),forest)
 await f.replace()
 const external=await f.sourceBytes()
 for(let i=0;i<2;i++){
  const refusal=await exportPatch({path:'never.json'})
  assert.equal(refusal.valid,false)
  assert.equal(refusal.previewStale,true)
  assert.equal(refusal.revision,baseline.revision)
  assert.equal(refusal.conflicts,1)
  assert.deepEqual(refusal.examples,[{x:4,y:68,z:4,biome:true,kind:'changed',previous:plain,actual:forest,next:river}])
  assert.equal((await status()).pendingPatches,0)
  await assert.rejects(readFile(join(f.root,'never.json')),{code:'ENOENT'})
 }
 assert.deepEqual((await readdir(f.root)).filter(n=>!n.startsWith('stage-')),files.filter(n=>!n.startsWith('stage-')))
 assert.deepEqual(await f.sourceBytes(),external)
 const inspected=await exportPatch({dryRun:true})
 assert.equal(inspected.valid,true)
 assert.equal(inspected.biomeCount,8)
 const exported=await exportPatch({path:'build.json'})
 assert.equal(exported.saveRequired,true)
 assert.equal(exported.count,72)
 assert.equal((await status()).pendingPatches,1)
 const packet=JSON.parse(await readFile(join(f.root,'build.json'),'utf8'))
 assert.equal(packet.format,'mc-map-patch-2')
 const cell=packet.biomeChanges.find(([x,y,z])=>x===1&&y===17&&z===1)
 assert.equal(packet.biomePalette[cell[4]],forest)
 assert.deepEqual(await f.sourceBytes(),external)
 assert.equal((await call('export_design',{format:'verify',dryRun:true})).waiting,72)
 await f.simulate(packet)
 assert.equal((await call('export_design',{format:'verify'})).applied,72)
 assert.equal((await status()).pendingPatches,0)
 await assert.rejects(exportPatch({dryRun:true}),/无需重复施工/)
 await call('save_project',{path:'applied.mcs'})
 const archived=parseProject(gunzipSync(await readFile(join(f.root,'applied.mcs'))).toString('utf8'))
 assert.equal(archived.patches[0].status,'applied')
 assert.equal(historyCount(archived.patches),72)
 await call('manage_design',{action:'remove',ids:[done.objectId,action.objectId]})
 const rollback=await exportPatch({path:'restore.json'})
 assert.equal(rollback.restored,72)
 const reverse=JSON.parse(await readFile(join(f.root,'restore.json'),'utf8'))
 await f.simulate(reverse)
 const final=await f.world.getChunk(0,0,true)
 assert.equal(blockAt(final,4,64,4),grass)
 assert.equal(biomeAt(final,4,68,4),forest)
 assert.equal(biomeAt(final,4,64,4),plain)
})

test('T11 · 混合示例从 PNG 与配方逐层重现，按区块分批，独立 ZIP 和关联历史全量核对',async t=>{
 const root=await temp(t)
 const report=JSON.parse(await readFile(new URL('../docs/verification/v0.7-mixed.json',import.meta.url),'utf8'))
 const project=parseProject(gunzipSync(await readFile(artifact('.mcs'))).toString('utf8'))
 const recipe=parseRecipe(await readFile(artifact('-recipe.json'),'utf8'))
 const image=readHeight(await readFile(artifact('.png')))
 const requests=mixedRequests(image,recipe)
 assert.equal(project.objects.length,11)
 assert.equal(requests.length,project.objects.length)
 assert.equal(project.world,undefined)
 let previous=fresh()
 for(let i=0;i<requests.length;i++){
  const [name,spec]=requests[i],expected=project.objects[i],layer=report.layers[i]
  const ctx=planningContext({project:previous})
  const c=await previewNature(ctx,{area:report.area,name,spec})
  assert.ok(c.ready,JSON.stringify(c.stats.problems))
  assert.equal(c.item.name,expected.name)
  assert.equal(c.stats.changed,layer.changed)
  assert.equal(c.stats.biomes,layer.biomes)
  assert.ok(isDeepStrictEqual(c.item.nature,expected.nature),'重建结果不一致 '+name)
  if(['brush','plants','river','lake'].includes(spec.kind)){
   const grid=createGrid(previous,report.area)
   let count=0
   for(const tile of c.item.nature.chunks){
    const {columns:a,originals,palette}=tile
    if(a.length===257)continue
    assert.ok(originals?.length)
    let offset=0,remaining=originals[0]
    for(let j=0;j<256;j++){
     const x=tile.cx*16+(j&15),z=tile.cz*16+(j>>4)
     for(let k=a[j]+3;k<a[j+1];k+=4)for(let y=a[k];y<=a[k+1];y++){
      const source=grid.block(x,y,z)
      assert.equal(palette[originals[offset+1]],source)
      assert.notEqual(palette[a[k+2]],source)
      count++
      if(--remaining===0){offset+=2;remaining=originals[offset]}
     }
    }
    assert.equal(offset,originals.length)
   }
   assert.equal(count,layer.changed)
  }
  previous=await acceptNature(ctx,c)
 }
 const worldConfig={flat:project.ground,name:project.name,items:project.objects,zones:project.zones}
 const plan=await compileWorld(worldConfig,true)
 assert.equal(plan.patches.length,report.world.batches)
 assert.ok(plan.patches.length>1)
 assert.equal(plan.patches.length,plan.records.length)
 assert.equal(plan.count,report.world.writes)
 assert.equal(plan.biomeCount,report.world.biomeWrites)
 const owners=new Map()
 for(let i=0;i<plan.patches.length;i++){
  const data=readPacket(plan.patches[i])
  assert.equal(data.format,'mc-map-patch-2')
  assert.ok(data.changes.length+data.biomeChanges.length<=500000)
  for(const [rows,shift] of [[data.changes,4],[data.biomeChanges,2]])
   for(const [x,_y,z,_target,before] of rows){
    assert.equal(before,-1)
    const key=(x>>shift)+','+(z>>shift)
    if(!owners.has(key))owners.set(key,i)
    assert.equal(owners.get(key),i,'同一区块的方块与群系不得拆批')
   }
 }
 assert.equal(owners.size,report.world.chunks)
 const folder=join(root,'mixed'),zip=join(root,'mixed.zip')
 await exportExampleWorld('v0.7-mixed',zip)
 await unpackTerrainWorld(zip,report.world.prefix,folder)
 const verified=await verifyTerrainWorld(folder,report.area,createGrid(project,report.area))
 assert.deepEqual(verified,report.world.verified)
 assert.equal(verified.cells,1843200)
 assert.equal(verified.quarts,28800)
 const history=await unpackHistory(plan.records)
 const world=await openWorld(folder)
 try{
  const checks=await verifyHistory(history,coords=>world.getChunks(coords,true))
  assert.equal(checks.applied,historyCount(history))
  assert.equal(checks.unavailable+checks.different+checks.waiting,0)
  assert.equal(checks.chunks,report.world.chunks)
 }finally{await world.close()}
})

test('T11 · 拒绝损坏的群系施工表、重复坐标及缺少原值的笔触，已删除对象的历史仍可载入',async t=>{
 const f=await fixture(t)
 const p=await f.layer(await f.layer(f.project,paint),biome)
 const patch=await f.patch(p)
 const encoded=serialized({...p,patches:patch.history})
 const intact=parseProject(encoded)
 assert.deepEqual(intact.patches,patch.history)
 const withoutObjects=parseProject(serialized({...intact,objects:[]}))
 assert.equal(withoutObjects.format,'mc-map-studio-3')
 assert.deepEqual(withoutObjects.patches,intact.patches)
 const corrupt=(change,pattern)=>{
  const data=JSON.parse(encoded)
  const [surface,cell]=data.objects.map(o=>o.nature.chunks[0])
  change(data.patches[0],surface,cell,data)
  assert.throws(()=>parseProject(JSON.stringify(data)),pattern)
 }
 for(const change of [
  h=>h.biomes.ids=['unrelated'],h=>h.biomes.status='applied',h=>h.biomes.biomeOnly=false,
  h=>h.biomeOnly=true,h=>h.ids[0]={x:3},h=>h.ids[0]='',h=>h.ids[1]=' ',
  h=>h.biomes.changes[0][6]=42,h=>h.biomes.changes[0][0]=3,h=>h.biomes.changes[0][3]=9999,
  h=>h.biomes.changes.push([...h.biomes.changes[0]]),h=>h.changes.push([...h.changes[0]]),
  h=>h.changes[0][6]=-1,h=>h.biomes.changes[0].pop(),h=>h.biomes.palette[0]='not a valid biome',
 ])corrupt(change,/施工/)
 const ints=(...values)=>Buffer.from(Int32Array.from(values).buffer).toString('base64')
 corrupt((h,b)=>delete b.originals,/笔触原值/)
 corrupt((h,b,g)=>delete g.originalBiomes,/群系原值/)
 corrupt((h,b)=>b.originals=ints(1,0),/笔触原值/)
 corrupt((h,b)=>b.originals=ints(64,9999),/笔触原值/)
 corrupt((h,b,g)=>g.originalBiomes=ints(0),/群系原值/)
 corrupt((h,b,g)=>g.originalBiomes=ints(...Array(8).fill(9999)),/群系原值/)
 corrupt((h,b,g)=>g.biomes=ints(0,16,0,0,16,0),/群系/)
 corrupt((h,b,g)=>g.version=22,/缺失|版本/)
 corrupt((h,b,g,data)=>data.objects[0].nature.version=22,/版本/)
 corrupt((h,b,g,data)=>data.format='mc-map-studio-2',/群系历史/)
})

test('v1 五列历史、v2 联动建筑与 v3 自然图层交替全量和增量保存，撤销重做及删除后仍能重开',async t=>{
 const f=await fixture(t)
 const natural=await f.layer(await f.layer(f.project,paint),biome)
 const {history}=await f.patch(natural)
 const earlier=await readFile(new URL('../docs/examples/v0.6-site.mcs',import.meta.url))
 const old={ids:['previously-deleted'],status:'pending',palette:[clay,grass],changes:[[-18,64,-9,0,1]]}
 const v1={...parseProject(gunzipSync(earlier).toString()),patches:[old]}
 const preset=presets.find(d=>d.name==='china-millennium')
 const assembly=proposal(exercise(preset,{x:32,y:64,z:32}),fresh()).objects
 const v2={...fresh(),objects:assembly,patches:[old]}
 const v3={...v2,objects:[...assembly,...natural.objects],patches:[old,...history]}
 const retained={...v3,objects:assembly}
 let before,snapshot
 for(const [p,version] of [[v1,1],[v2,2],[v3,3],[v2,2],[v3,3],[retained,3],[v2,2],[v1,1]]){
  const delta=structuredClone(archiveDelta(before,p))
  snapshot=archiveSnapshot(snapshot,delta)
  const full=serialize(p,initialView()),incremental=serialize(snapshot,initialView())
  assert.deepEqual(JSON.parse(incremental),JSON.parse(full))
  const saved=parseProject(incremental)
  assert.equal(saved.format,'mc-map-studio-'+version)
  assert.deepEqual(saved.patches,p.patches)
  assert.equal(saved.patches[0].ids[0],'previously-deleted')
  assert.equal(saved.patches[0].changes[0].length,5)
  if(version>=2)assert.ok(saved.objects[0].assembly)
  if(version===3)assert.equal(saved.patches[1].biomes.changes.length,8)
  before=p
 }
 assert.deepEqual(earlier,await readFile(new URL('../docs/examples/v0.6-site.mcs',import.meta.url)))
})

test('T11 · 纯群系跨负坐标与全高分区，重复覆盖后只输出最终单元，取消分批不改工程',async t=>{
 const root=await temp(t)
 const extent=box(-64,63,-96,95)
 let p=fresh('分区群系')
 for(const id of [river,forest,'minecraft:meadow']){
  const ctx=planningContext({project:p})
  const c=await previewNature(ctx,{area:extent,spec:{...biome,id}})
  assert.ok(c.ready)
  assert.equal(c.stats.biomes,147456)
  assert.equal(c.stats.changed,0)
  p=await acceptNature(ctx,c)
 }
 const request={flat:64,items:p.objects,zones:[],name:p.name}
 const before=serialized(p)
 const controller=new AbortController()
 const cancelled=compileWorld(request,true,controller.signal)
 queueMicrotask(()=>controller.abort())
 await assert.rejects(cancelled,{name:'AbortError'})
 assert.ok(serialized(p)===before,'取消分批后工程发生变化')
 assert.deepEqual(await readdir(root),[])
 const plan=await compileWorld(request,true)
 assert.equal(plan.count,147456)
 assert.equal(plan.biomeCount,147456)
 assert.equal(plan.chunks,96)
 assert.equal(plan.patches.length,2)
 assert.deepEqual(plan.problems,[])
 const visits=new Uint8Array(147456)
 for(const packet of plan.patches){
  const data=readPacket(packet)
  assert.deepEqual(data.palette,[])
  assert.deepEqual(data.changes,[])
  assert.deepEqual(data.biomePalette,['minecraft:meadow'])
  for(const [x,y,z,n,b] of data.biomeChanges){
   assert.ok(x>=-16&&x<=15&&y>=-16&&y<=79&&z>=-24&&z<=23)
   assert.equal(n,0)
   assert.equal(b,-1)
   visits[((y+16)*48+(z+24))*32+(x+16)]++
  }
 }
 assert.ok(visits.every(n=>n===1))
 const generated=await createFlatWorld({parent:root,folder:'quart-columns',name:p.name,ground:64,patch:plan.patches,
  spawn:{x:0,z:0},spawnRadius:0})
 const world=await openWorld(generated.path)
 try{
  const history=await unpackHistory(plan.records)
  const result=await verifyHistory(history,coords=>world.getChunks(coords,true))
  assert.equal(result.applied,147456)
  assert.equal(result.unavailable+result.different+result.waiting,0)
  for(const [x,z] of [[-64,-96],[-1,-1],[0,0],[63,95]]){
   const c=await world.getChunk(x>>4,z>>4,true)
   assert.equal(biomeAt(c,x,-64,z),'minecraft:meadow')
   assert.equal(biomeAt(c,x,319,z),'minecraft:meadow')
   assert.equal(blockAt(c,x,-64,z),'minecraft:bedrock')
   assert.equal(blockAt(c,x,64,z),grass)
  }
 }finally{await world.close()}
})

test('旧版示例按原有格式重开，工程内容可再次全量与增量归档',async()=>{
 const examples=new URL('../docs/examples/',import.meta.url)
 const selected=(await readdir(examples)).filter(name=>/^v0\.[3-6]-.*\.mcs$/.test(name))
 assert.ok(selected.includes('v0.6-site.mcs'))
 assert.ok(selected.includes('v0.3-city.mcs'))
 for(const name of selected){
  const raw=JSON.parse(gunzipSync(await readFile(new URL(name,examples))))
  const p=parseProject(JSON.stringify(raw))
  assert.equal(p.format,raw.format)
  const snapshot=archiveSnapshot(undefined,structuredClone(archiveDelta(undefined,p)))
  const full=serialize(p,p.view),incremental=serialize(snapshot,p.view)
  const saved=parseProject(incremental)
  assert.equal(saved.format,p.format)
  assert.equal(saved.objects.length,p.objects.length)
  assert.deepEqual(JSON.parse(incremental),JSON.parse(full))
  assert.deepEqual(saved.patches,p.patches)
 }
})
