import './isolate-profile.cjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {writeFile,readFile,mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {gzipSync,gunzipSync} from 'node:zlib'
import {tools} from '../mcp/tools.cjs'
import {tools as editorTools} from '../mcp/editor-tools.cjs'
import {readPack,installPack,removePack,manifestZip} from '../world/pack-files.cjs'
import {validateGeneratorDefaults} from '../world/packs.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {verifyUrbanWorld} from '../tools/urban-example.mjs'
import {bundle} from './bundle.mjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'
import {context,estateSite} from './fixtures/estate.mjs'
import {infillSite} from './fixtures/infill.mjs'
import {crossing} from './fixtures/neighborhood.mjs'

const {setPacks,planDistrict,replanDistrict,districtProject,generatorSnapshot,districtSpec,
 initialView,parseProject,serialize,interpretDistrict,districtModelRequest}=bundle(`
 export {setPacks} from './world/packs.cjs'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {districtSpec} from './src/urban/spec'
 export {generatorSnapshot} from './src/estate/generators'
 export {initialView,parseProject,serialize} from './src/model'
 export {interpretDistrict,districtModelRequest} from './src/urban/intent'
`)
const example=await readPack(fileURLToPath(new URL('./fixtures/estate-pack/',import.meta.url)))
const pack={...example,origin:'local',enabled:true}
const ref='qingyin-residential/work-unit-1990s@1'
const view=initialView()
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const raw=({spec:{area,estate}})=>({area,estate:{...estate,generator:{ref}}})

test('D01 · 工作线程快照仅来自选中的有效版本，双向隔离生成器参数与同名冲突包',t=>{
 t.after(()=>setPacks([]))
 const active=structuredClone(pack),conflict=structuredClone(pack)
 conflict.conflict=true
 conflict.manifest.version='0.1'
 conflict.digest='c'.repeat(64)
 const site=estateSite(),read=()=>districtSpec(site.project,raw(site)).estate
 setPacks([conflict,active])
 const expected=read(),snapshot=generatorSnapshot(ref)
 assert.equal(snapshot.length,1)
 const [copy]=snapshot
 assert.equal(copy.manifest.version,expected.generator.version)
 assert.equal(copy.digest,expected.generator.digest)
 copy.manifest.generators[0].defaults.estate.crowding=88
 assert.deepEqual(read(),expected)
 const next=generatorSnapshot(ref)
 active.manifest.generators[0].defaults.estate.building.floors=9
 setPacks(next)
 assert.deepEqual(read(),expected)
})

test('建筑包只指定支路时，按所选年代的默认主路核对宽度',()=>{
 const estate={walk:{branchWidth:4}}
 for(const era of ['garden','tower'])validateGeneratorDefaults({era,estate})
 for(const era of ['factory','nineties','renewal'])assert.throws(()=>validateGeneratorDefaults({era,estate}),/支路/)
 assert.throws(()=>validateGeneratorDefaults({estate}),/支路/)
})

test('D01 · 参数优先级、工作线程快照、包切换与缺包时已展开工程的完整性',async t=>{
 const site=estateSite(),{project:p,ctx}=site,spec=raw(site)
 t.after(()=>setPacks([]))
 setPacks([pack])
 const original=serialize(p,view)
 const normalized=districtSpec(p,spec)
 const {estate:e}=normalized
 assert.deepEqual(e.generator,{ref,version:'1.0.0',digest:pack.digest})
 assert.equal(e.building.floors,6)
 assert.equal(e.crowding,62)
 assert.equal(e.walk.branchWidth,2)
 const explicit=districtSpec(p,{...spec,counts:{residential:4},estate:{
  ...spec.estate,building:{floors:8},wall:{style:'hedge'},walk:{surface:'stone'}}})
 assert.deepEqual(explicit.estate.building,{...e.building,floors:8})
 assert.equal(explicit.counts.residential,4)
 assert.equal(explicit.estate.wall.style,'hedge')
 assert.equal(explicit.estate.walk.surface,'stone')
 assert.equal(explicit.estate.walk.branchWidth,2)
 for(const generator of [{ref,version:'1.0.0'},{ref,digest:pack.digest},{ref,items:[]},{ref:'bad'}])
  assert.throws(()=>districtSpec(p,{...spec,estate:{...spec.estate,generator}}))
 const snapshot=generatorSnapshot(ref)
 assert.deepEqual(snapshot[0].files,{})
 setPacks(structuredClone(snapshot))
 const c=await planDistrict(ctx,normalized)
 ready(c)
 setPacks([pack])
 const planted=districtProject(p,c)
 const data=serialize(planted,view)
 assert.ok(!data.includes('generators')&&!data.includes('documents'))
 for(const changed of [[],[{...pack,enabled:false}],[{...pack,digest:'b'.repeat(64)}],
  [{...pack,manifest:{...pack.manifest,version:'1.0.1'}}]]){
  setPacks(changed)
  const reopened=parseProject(data)
  assert.equal(serialize(reopened,view),data)
  assert.throws(()=>districtProject(p,c),/小区生成器|建筑包/)
  await assert.rejects(replanDistrict(ctx,c,{estate:{era:'garden'}}),/小区生成器|建筑包/)
  await assert.rejects(planDistrict(context(reopened),{area:spec.area,revisit:c.estate.record.groups[0][0]}),/小区生成器|建筑包/)
  assert.equal(serialize(p,view),original)
 }
 setPacks([pack])
 const restored=await planDistrict(context(parseProject(data)),{area:spec.area,revisit:c.estate.record.groups[0][0]})
 ready(restored)
 assert.deepEqual(restored.batches,[])
 const previous=parseProject(data)
 const changed=await replanDistrict(context(previous),restored,{estate:{era:'tower'}})
 ready(changed)
 assert.deepEqual(changed.spec.estate.generator,e.generator)
 assert.equal(changed.spec.estate.building.floors,12)
 setPacks([{...pack,digest:'c'.repeat(64)}])
 assert.throws(()=>districtProject(previous,changed),/版本或内容已变化/)
 assert.equal(serialize(previous,view),data)
 setPacks([pack])
 const revised=await replanDistrict(context(previous),restored,{estate:{era:'tower'}})
 ready(revised)
 const final=districtProject(previous,revised)
 assert.deepEqual(final.estates[0].spec.estate.generator,e.generator)
 assert.deepEqual(final.estates[0].ids,planted.estates[0].ids)
 assert.ok(final.objects.filter(o=>o.kind==='building').every(o=>o.floors===12))
})

test('E01 · 两端明确范围与保留项，逐块预审后一次提交，两院重访互不影响',async t=>{
 const site=infillSite(),{project,area,fill,spec}=site
 const prompt='按九十年代商住街自动填充，最多 2 个小区，每院 6 栋，带院落绿化'
 const local=interpretDistrict(project,prompt,{area})
 assert.deepEqual(local.spec?.fill,fill,JSON.stringify(local.questions))
 const bare=interpretDistrict(project,'沿街补建，不做院内绿化',spec)
 assert.ok(bare.spec?.fill&&!bare.spec.fill.planting)
 assert.ok(interpretDistrict(project,'不要院落绿化，带院内绿化',spec).questions.length)
 assert.throws(()=>districtModelRequest(project,prompt,{area}),/本地理解/)
 assert.ok(interpretDistrict(project,'自动填充，拆掉保留住宅',spec).questions.length)
 for(const extra of [{city:{water:'none'}},{street:{roadId:fill.roadId}},{counts:{shop:5}},{revisit:'keep'}])
  assert.throws(()=>districtSpec(project,{...spec,...extra}))
 const editor=await districtEditor(site,view),host=await districtClient(editorTools,editor.dispatch)
 t.after(()=>{host.close();editor.close()})
 const {revision}=await host.call('studio_status')
 const submit=s=>host.call('submit_district',{spec:s,title:'梧桐路填充',revision})
 await assert.rejects(submit({...spec,fill:{...fill,items:[]}}))
 const ticket=await submit(spec)
 assert.equal(ticket.status,'pending')
 const review=await editor.review(ticket.proposalId)
 const c=await planDistrict(editor.vp,review.spec)
 ready(c)
 const invalid=structuredClone(c)
 invalid.fill.estates[0].groups[0].pop()
 assert.throws(()=>districtProject(project,invalid),/变化/)
 const next=districtProject(project,c)
 assert.equal(editor.submitted.length,0)
 review.confirm(next,c.items[0].id,area)
 assert.equal(editor.submitted.length,1)
 const status=await host.call('studio_status')
 assert.equal(status.estates.length,2)
 assert.equal(status.landscapes.length,1)
 assert.ok(status.streets[0].objects>0)
 assert.deepEqual(next.objects.slice(0,project.objects.length),project.objects)
 const p=parseProject(serialize(next,view))
 const [a,b]=p.estates
 const trial=await planDistrict(context(p),{area:a.spec.area,revisit:a.groups[0][0]})
 ready(trial)
 const facade=p.objects.find(o=>o.id===a.ids['home-2']).facade==='ribbon'?'frame':'ribbon'
 const edit=await replanDistrict(context(p),trial,{estate:{home:2,facade}})
 ready(edit)
 assert.deepEqual(edit.diff.changed,[a.ids['home-2']])
 const revised=districtProject(p,edit)
 assert.deepEqual(revised.estates[1],b)
 assert.deepEqual(revised.landscapes,p.landscapes)
})

for(const mode of ['pack','fill'])test(mode+' · 独立 MCP 试算、另存、恢复和临时 Java 1.20.1 世界回读',async t=>{
 const {dir,cleanup}=await temporary()
 const home=join(dir,'profile'),root=join(dir,'projects')
 await mkdir(home);await mkdir(root)
 const prev=process.env.MCARCHER_PACK_HOME
 process.env.MCARCHER_PACK_HOME=home
 let session,cli
 t.after(async()=>{
  process.env.MCARCHER_PACK_HOME=prev
  cli?.close()
  try{await session?.close()}finally{await cleanup()}
 })
 const isPack=mode==='pack',site=isPack?estateSite():crossing()
 if(isPack){
  const zip=join(dir,'sample.zip')
  await writeFile(zip,manifestZip(example.manifest))
  await installPack(home,await readPack(zip))
 }
 const initial=serialize(site.project,view)
 const file=join(root,'site.mcs')
 await writeFile(file,initial)
 // Run the actual Node host so pack discovery resolves its own install root.
 const require=createRequire(import.meta.url)
 const host=require.resolve('../dist/session.cjs')
 async function start(){
  delete require.cache[host]
  const {createSession}=require(host)
  session=await createSession({root,project:'site.mcs'})
  cli=await districtClient(tools,session.call)
 }
 await start()
 const status=()=>cli.call('studio_status')
 const first=await status()
 let revision=first.revision
 async function send(name,args={}){
  const r=await cli.call(name,{revision,...args})
  revision=r.revision
  return r
 }
 const spec=isPack?raw(site):site.spec
 if(isPack)assert.equal(first.generators.find(g=>g.ref===ref).digest,pack.digest)
 const preview=await send('plan_district',spec)
 ready(preview)
 if(isPack){
  const facade=await send('replan_district',{districtId:preview.districtId,edit:{estate:{home:1,facade:'ribbon'}}})
  ready(facade)
  assert.equal(facade.spec.estate.generator.digest,pack.digest)
  await send('cancel_district',{districtId:facade.districtId})
 }else{
  assert.equal(preview.fill.estimate.estates,2)
  assert.equal(preview.fill.estimate.shops,16)
  assert.ok(preview.fill.yardObjects>0)
  assert.ok(preview.fill.parcels.some(q=>q.kind==='vacant'&&q.reason))
  assert.equal(preview.fill.estates.length,2)
  assert.doesNotMatch(JSON.stringify(preview.fill),/"(?:digests|reviewKey|template|blocks)":/)
 }
 assert.deepEqual(await status(),first)
 await assert.rejects(send('apply_district',{districtId:preview.districtId,confirm:false}))
 await send('apply_district',{districtId:preview.districtId,confirm:true})
 const checkpoint=await status()
 assert.equal(checkpoint.estates.length,isPack?1:2)
 await assert.rejects(send('save_project'),/另存|首次保存/)
 await send('manage_design',{action:'undo'})
 assert.equal((await status()).estates,undefined)
 await send('manage_design',{action:'redo'})
 assert.deepEqual((await status()).estates,checkpoint.estates)
 await send('save_project',{path:'final.mcs'})
 assert.equal(await readFile(file,'utf8'),initial)
 const data=gunzipSync(await readFile(join(root,'final.mcs'))).toString('utf8')
 assert.ok(!data.includes(preview.districtId)&&!data.includes(dir))
 const p=parseProject(data)
 if(isPack){
  // Start a fresh host with no cached generator. Existing geometry must
  // remain exportable even when the recipe can no longer be recomputed.
  cli.close()
  await session.close()
  await removePack(home,pack.manifest.id)
  await start()
  const cold=await status()
  assert.ok(!cold.generators.some(g=>g.ref===ref))
  revision=cold.revision
 }
 await send('open_project',{mode:'open',path:'final.mcs'})
 assert.deepEqual((await status()).estates,checkpoint.estates)
 if(isPack){
  const current=await status()
  await assert.rejects(send('plan_district',{area:spec.area,revisit:p.estates[0].groups[0][0]}),/小区生成器|建筑包/)
  assert.deepEqual(await status(),current)
 }else{
  const [a,b]=p.estates,home=a.groups[0][0],other=b.groups[0][0]
  assert.notEqual(a.spec.estate.gates[0].targetRoadIds[0],b.spec.estate.gates[0].targetRoadIds[0])
  const read=async id=>{
   const {revision,...item}=await cli.call('read_object',{id})
   return item
  }
  const left=await read(home),right=await read(other)
  const current=await send('plan_district',{area:a.spec.area,revisit:home})
  ready(current)
  const next=await send('replan_district',{districtId:current.districtId,edit:{estate:{era:'factory'}}})
  ready(next)
  await send('apply_district',{districtId:next.districtId,confirm:true})
  const changed=await read(home)
  assert.deepEqual([left.floors,changed.floors],[6,5])
  assert.deepEqual(await read(other),right)
  for(const [action,expected] of [['undo',left],['redo',changed],['undo',left]]){
   await send('manage_design',{action})
   assert.deepEqual(await read(home),expected)
   assert.deepEqual(await read(other),right)
  }
  assert.deepEqual((await status()).estates,checkpoint.estates)
 }
 const result=await send('export_design',{format:'world',path:'world',spawn:{x:0,z:isPack?41:7}})
 assert.ok(result.valid,JSON.stringify(result.issues))
 const checked=await verifyUrbanWorld(p,join(root,'world'))
 assert.equal(checked.cells,result.count)
 t.diagnostic(mode+' · '+checked.chunks+' 个区块，核对 '+checked.cells+' 格')
})
