import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tools} from '../mcp/tools.cjs'
import {tools as editorTools} from '../mcp/editor-tools.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'

const {planDistrict,replanDistrict,districtProject,savedEstates,serialize,parseProject,initialView,interpretDistrict,
 archiveDelta,archiveSnapshot,bounds,generate,compileBoxes}=bundle(`
 export {compileBoxes} from './src/structure'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {interpretDistrict} from './src/urban/intent'
 export {districtProject} from './src/urban/stage'
 export {savedEstates} from './src/estate/spec'
 export {serialize,parseProject,initialView,bounds} from './src/model'
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {generate} from './engine/index.ts'
`)
const area={...estateSite().spec.area,minX:-80,maxX:80,minZ:-55,maxZ:85}
const street={roadId:'public-south',density:85}
const run=(p,patch={},a=area)=>planDistrict(context(p),{area:a,street:{...street,...patch}})
const save=p=>serialize(p,initialView())
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const reopen=(p,c)=>{ready(c);return parseProject(save(districtProject(p,c)))}
const byId=(p,id)=>p.objects.find(o=>o.id===id)
function shapes(p){
 return Object.fromEntries(p.streets[0].links.map(l=>{
  const cells=[]
  generate([byId(p,l.id)],(...args)=>cells.push(args.slice(0,4)))
  return [l.key,cells]
 }))
}

test('C02 · 按里程稳定复种、缩小范围、锁定与手改保护，首次与重复试算均可取消',async()=>{
 const {project}=estateSite(),first=await run(project,{density:35})
 const a=reopen(project,first),again=await run(a,{density:35})
 ready(again)
 assert.equal(again.batches.length,0)
 const dense=reopen(a,await run(a,{density:100}))
 const back=reopen(dense,await run(dense,{density:35}))
 assert.deepEqual(shapes(a),shapes(back))
 const left=dense.objects.filter(o=>o.kind==='prefab'&&bounds(o).minX<0)
 const right=dense.objects.filter(o=>o.kind==='prefab'&&bounds(o).minX>=0)
 assert.ok(left.length>3&&right.length>3)
 right[0].locked=true
 right[1].name='人工调整'
 const before=save(dense)
 const c=await run(dense,{density:0,furniture:false},{...area,minX:0})
 const partial=reopen(dense,c)
 assert.ok(c.street.removed.length>0)
 for(const o of [...left,...right.slice(0,2)])assert.deepEqual(byId(partial,o.id),o)
 assert.equal(save(dense),before)
 const cancel=new AbortController()
 await assert.rejects(planDistrict(context(dense),{area,street},{signal:cancel.signal,onProgress(stage){
  if(stage.includes('绿化'))cancel.abort()
 }}),{name:'AbortError'})
 assert.equal(save(dense),before)
 const scoped=await replanDistrict(context(project),first,{area:{...area,minX:0},street:{density:0,furniture:false}})
 const after=reopen(project,scoped)
 for(const o of a.objects.filter(o=>bounds(o).minX<0))assert.deepEqual(byId(after,o.id),o)
 await assert.rejects(replanDistrict(context(project),first,{area:{...area,minX:-81},street:{density:20}}),/超出/)
})

test('C02 · 六栋共院移门仅调整冲突点，保留全部远端资产，锁定的冲突点会拦截',async()=>{
 const {project,spec,ctx}=estateSite()
 const site=reopen(project,await planDistrict(ctx,spec))
 const p=reopen(site,await run(site))
 const [{area:box,revisit}]=savedEstates(p)
 const check=async p=>{
  const ctx=context(p)
  const current=await planDistrict(ctx,{area:box,revisit})
  ready(current)
  return replanDistrict(ctx,current,{estate:{gateOffset:56}})
 }
 const moved=await check(p)
 const after=reopen(p,moved)
 const affected=[...moved.estate.plants.changed,...moved.estate.plants.removed]
 assert.ok(affected.length&&affected.length<6)
 assert.equal(moved.access.passed,6)
 assert.equal(after.estates[0].target.x,8)
 for(const o of p.objects)if(!affected.includes(o.id)&&![moved.ids['wall-south'],moved.ids['path-gate']].includes(o.id))
  assert.deepEqual(byId(after,o.id),o)
 ready(await planDistrict(context(after),{area:box,revisit}))
 const locked=byId(p,affected[0])
 locked.locked=true
 const blocked=await check(p)
 assert.ok(!blocked.ready&&blocked.issues.some(i=>i.code==='GATE_PLANTS'))
 assert.throws(()=>districtProject(p,blocked))
 locked.locked=false
 locked.name='手工树池'
 assert.equal((await check(p)).ready,false)
})

test('向东、西移门时沿整段新接驳调整冲突长椅，保留未受影响的设施',async()=>{
 const {project,spec,ctx}=estateSite()
 const site=reopen(project,await planDistrict(ctx,spec))
 const p=reopen(site,await run(site,{seed:41,density:25,spacing:8,clearWidth:3}))
 const [{area,revisit}]=savedEstates(p)
 for(const gateOffset of [40,56]){
  const source=context(p),prior=await planDistrict(source,{area,revisit})
  const moved=await replanDistrict(source,prior,{estate:{gateOffset}})
  const next=reopen(p,moved)
  const changes=new Set([...moved.diff.changed,...moved.diff.removed])
  assert.ok(p.objects.some(o=>changes.has(o.id)&&o.name==='沿路长椅'))
  for(const o of p.objects)if(!changes.has(o.id))assert.deepEqual(byId(next,o.id),o)
  assert.equal(moved.access.passed,6)
  ready(await planDistrict(context(next),{area,revisit}))
 }
})

test('移门不涉及绿化时仍复核整段净宽，不能用已删除的树补足最低树数',async()=>{
 const {project,spec,ctx}=estateSite()
 const site=reopen(project,await planDistrict(ctx,spec))
 const [{area,revisit}]=savedEstates(site)
 async function move(p){
  const source=context(p),prior=await planDistrict(source,{area,revisit})
  ready(prior)
  return replanDistrict(source,prior,{estate:{gateOffset:56}})
 }
 const paved=reopen(site,await run(site,{density:0,furniture:false,paving:'bricks'}))
 ready(await move(paved))
 paved.objects.push(compileBoxes('wall',{x:0,y:0,z:0},'远端挡墙',
  [[22,65,50,22,66,52,'minecraft:bricks']],{cells:0,writes:0,volume:0}))
 const blocked=await move(paved)
 assert.ok(!blocked.ready&&blocked.issues.some(i=>i.message.includes('连续净宽')))
 assert.throws(()=>districtProject(paved,blocked))
 const planted=reopen(site,await run(site,{minimumTrees:49}))
 ready(await move(planted))
 const far=planted.streets[0].links.find(l=>l.key.startsWith('tree-')&&l.key.includes('-r-'))
 planted.objects=planted.objects.filter(o=>o.id!==far.id)
 const sparse=await move(planted)
 assert.ok(!sparse.ready&&sparse.issues.some(i=>i.message.includes('最低树数')))
 assert.throws(()=>districtProject(planted,sparse))
})

test('铺装指令保留全部树木，工程重开仍保持真实编号，校验篡改及强制最低树数',async()=>{
 const {project}=estateSite()
 const p=reopen(project,await run(project))
 const answer=interpretDistrict(p,'只换人行道的铺砖，不能砍树',{area})
 assert.ok(answer.spec.street.pavingOnly)
 const c=await planDistrict(context(p),answer.spec)
 const q=reopen(p,c)
 assert.equal(q.objects[0].sidewalkMaterial,'minecraft:stone_bricks')
 assert.deepEqual(c.diff.changed,[street.roadId])
 assert.deepEqual(q.objects.slice(1),p.objects.slice(1))
 assert.deepEqual(p.streets,q.streets)
 const snapshot=archiveSnapshot(undefined,structuredClone(archiveDelta(undefined,p)))
 const undo=archiveSnapshot(snapshot,structuredClone(archiveDelta(p,project)))
 assert.equal(undo.streets,undefined)
 const restored=archiveSnapshot(undo,structuredClone(archiveDelta(project,p)))
 assert.deepEqual(restored.streets,p.streets)
 for(const patch of [{density:101},{seed:-1},{spacing:6},{clearWidth:4},{palette:'tree'},{paving:'minecraft:water'},{pavingOnly:true},{items:[]}]){
  await assert.rejects(run(p,patch))
 }
 const few=await run(p,{density:0,minimumTrees:1})
 assert.ok(!few.ready&&few.issues.some(i=>i.code==='TREE_MINIMUM'))
 for(const mutate of [r=>r.links[0].id=r.links[1].id,r=>r.links[0].key='../x',r=>r.version=2,
  r=>r.spec.spacing=3,r=>r.links[0].digest='',r=>r.extra=true]){
  const doc=JSON.parse(save(p))
  mutate(doc.streets[0])
  assert.throws(()=>parseProject(JSON.stringify(doc)))
 }
 const tampered=structuredClone(c)
 tampered.street.width.minimum=0
 assert.throws(()=>districtProject(p,tampered))
 const need=interpretDistrict(project,'街道绿化用香樟，株距九格，密度百分之七十',{area})
 assert.equal(need.spec.street.density,70)
 assert.equal(need.spec.street.palette,'camphor')
})

test('两端 MCP 审批前无写入，试算街树、检查净宽、旧工程另存与撤销重做',async t=>{
 const {project}=estateSite(),temp=await temporary(),view=initialView()
 let cli,editor,host,session
 t.after(async()=>{
  cli?.close();host?.close();editor?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 const path=join(temp.dir,'site.mcs'),data=save(project)
 await writeFile(path,data)
 session=await (bundle("export {createSession} from './mcp/session'").createSession)({root:temp.dir,project:'site.mcs'})
 cli=await districtClient(tools,session.call)
 editor=await districtEditor({project,area},view)
 host=await districtClient(editorTools,editor.dispatch)
 const ticket=await host.call('submit_district',{title:'绿化街道',spec:{area,street},revision:(await host.call('studio_status')).revision})
 assert.equal(ticket.status,'pending')
 const panel=await editor.review(ticket.proposalId)
 const local=await planDistrict(editor.vp,panel.spec)
 ready(local)
 assert.equal(editor.submitted.length,0)
 const start=await cli.call('studio_status')
 let revision=start.revision
 const call=async(name,args)=>{
  const r=await cli.call(name,{revision,...args})
  revision=r.revision
  return r
 }
 const preview=await call('plan_district',{area,street})
 assert.ok(preview.ready)
 assert.equal(preview.street.trees,local.street.trees)
 assert.ok(!JSON.stringify(preview.street).includes('digest'))
 const {districtId}=preview
 const inspection=await call('inspect_district',{mode:'sidewalkWidth',roadId:street.roadId,districtId})
 assert.equal(inspection.minimum,preview.street.width.minimum)
 const edit=await call('replan_district',{districtId,edit:{street:{density:30}}})
 assert.ok(edit.ready&&edit.street.trees<preview.street.trees)
 await call('cancel_district',{districtId:edit.districtId})
 assert.deepEqual(await cli.call('studio_status'),start)
 await call('apply_district',{districtId,confirm:true})
 await assert.rejects(call('save_project',{}),/首次保存街道绿化/)
 await call('manage_design',{action:'undo'})
 assert.equal((await cli.call('studio_status')).streets,undefined)
 await call('manage_design',{action:'redo'})
 await call('save_project',{path:'planted.mcs'})
 assert.equal(await readFile(path,'utf8'),data)
 await call('open_project',{mode:'open',path:'planted.mcs'})
 const [saved]=(await cli.call('studio_status')).streets
 assert.equal(saved.street.roadId,street.roadId)
 const again=await call('plan_district',{area,street})
 assert.ok(again.ready&&!again.batches.length)
 panel.confirm(districtProject(editor.state.p,local),local.items[0].id,area)
 assert.equal((await host.call('studio_status')).streets[0].objects,saved.objects)
})
