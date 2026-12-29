import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {gunzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {temporary} from '../world/test/fixtures.cjs'
import {tools} from '../mcp/tools.cjs'
import {tools as desktopTools} from '../mcp/editor-tools.cjs'
import {bundle} from './bundle.mjs'
import {citySite,cityPrompt,planningContext} from './fixtures/city.mjs'
import {districtEditor,districtClient,wire} from './fixtures/city-mcp.mjs'

const {createSession,initialView,serialize,parseProject,districtSpec,planDistrict,replanDistrict,
 districtProject,design,emitBiomes,auditDistrict}=bundle(`
 export {createSession} from './mcp/session'
 export {initialView,serialize,parseProject,design} from './src/model'
 export {emitBiomes} from './src/terrain/store'
 export {auditDistrict} from './src/district-audit'
 export {districtSpec} from './src/urban/spec'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
`)

const sparse='锁定仓库和西侧区域，只把东侧住宅从 10 栋减至 7 栋、楼距改为 8 格。'
const resultFields=['ready','spec','survey','placed','shortfall','batches','construction','alternatives','diff','lockAreas','lockLotIds']
const withoutRevision=({revision,...value})=>value

/** Compare the actual wire report with direct objects. Only the bounded
 * public summaries should cross the protocol, never palettes or voxels. */
function compareReport(report,plan){
 assert.ok(plan.ready,JSON.stringify(plan.issues))
 assert.ok(report.ready,JSON.stringify(report.issues))
 for(const key of resultFields)assert.deepEqual(report[key],plan[key]===undefined?undefined:wire(plan[key]),key)
 assert.equal(report.connected,plan.network.connected)
 assert.deepEqual(report.joins,wire(plan.network.joins))
 assert.deepEqual(report.deadEnds,wire(plan.network.deadEnds))
 assert.equal(report.access.passed,plan.access.passed)
 assert.equal(report.access.checked,plan.access.checked)
 assert.equal(report.access.failed,0)
 assert.equal(report.city.algorithm,plan.city.record.algorithm)
 assert.equal(report.city.variant,plan.city.record.variant)
 assert.deepEqual(report.city.scores,wire(plan.city.scores))
 assert.deepEqual(report.city.locks,plan.city.locks)
 assert.deepEqual(report.city.before,plan.city.before)
 assert.deepEqual(report.city.layers,plan.city.layers.map(({id,stage,stats:s})=>({
  id,stage,changed:s.changed,columns:s.columns,biomes:s.biomes,chunks:s.chunks,batches:s.batches.length})))
 assert.equal(report.city.routeCount,plan.city.routes.length)
 assert.equal(report.city.routesTruncated,false)
 assert.equal(report.city.dependencyCount,plan.city.record.links.length)
 assert.equal(report.city.dependenciesTruncated,false)
 assert.equal(report.issuesTruncated,false)
 assert.deepEqual(report.city.routes,wire(plan.city.routes))
 assert.deepEqual(report.city.dependencies,wire(plan.city.record.links.map(({id,lot,stage,needs})=>({
  id,lot,stage,total:needs.length,needs:needs.slice(0,32)}))))
 const ids=new Map(plan.items.map(o=>[o.id,o]))
 assert.equal(report.roads.length,plan.network.roads.length)
 for(const road of report.roads){
  const o=ids.get(road.objectId)
  assert.equal(o.kind,'road')
  assert.equal(o.network.grade,road.level)
  assert.equal(road.controls,o.network.controls.length)
  assert.deepEqual(road.points,wire(o.network.controls.slice(0,64)))
  assert.deepEqual(road.spans,wire(o.network.spans.map(({from,to,kind})=>({from,to,kind}))))
  for(const key of ['width','sidewalk','material','sidewalkMaterial','lamps','foundation'])assert.equal(road[key],o[key])
 }
 assert.equal(report.buildings.length,plan.items.filter(o=>o.kind==='building').length)
 for(const o of report.buildings){
  const actual=wire(ids.get(o.id))
  assert.equal(actual.kind,'building')
  for(const [key,value] of Object.entries(o))assert.deepEqual(value,actual[key],o.id+' '+key)
 }
 assert.deepEqual(report.lots,wire(plan.lots.map(l=>({...l,objectId:l.buildingId?plan.ids[l.buildingId]:undefined}))))
 assert.doesNotMatch(JSON.stringify(report),/"(?:reviewKey|evidence|originalBiomes|palette|heights|originals|blockEntities|controlPoints|sections)":/)
}

function stream(items,emit){
 const hash=createHash('sha256')
 let size=0,text=''
 emit(items,(x,y,z,value)=>{
  text+=x+','+y+','+z+' '+value+'\n'
  if(!(++size%4096)){hash.update(text);text=''}
 })
 return {size,sha256:hash.update(text).digest('hex')}
}

function compareProject(actual,expected,reference){
 const disk=parseProject(serialize(actual,initialView()))
 assert.equal(disk.format,'mc-map-studio-4')
 assert.deepEqual(disk.cityPlans,expected.cityPlans)
 assert.deepEqual(disk.zones,expected.zones)
 assert.deepEqual(disk.marks,expected.marks)
 assert.deepEqual(disk.objects.map(o=>o.id),expected.objects.map(o=>o.id))
 for(const [i,o] of disk.objects.entries())assert.deepEqual(o,expected.objects[i],o.id)
 assert.deepEqual(stream(disk.objects,design),reference.blocks)
 assert.deepEqual(stream(disk.objects,emitBiomes),reference.biomes)
}

async function hosts(t,site){
 const tmp=await temporary(),name='site.mcs',source=serialize(site.project,initialView())
 let session,editor,server,desktop
 t.after(async()=>{
  server?.close();desktop?.close();editor?.close()
  try{await session?.close()}finally{await tmp.cleanup()}
 })
 await writeFile(join(tmp.dir,name),source)
 session=await createSession({root:tmp.dir,project:name})
 editor=await districtEditor(site,initialView())
 server=await districtClient(tools,session.call)
 desktop=await districtClient(desktopTools,editor.dispatch)
 const unchanged=async ()=>{
  assert.equal(await readFile(join(tmp.dir,name),'utf8'),source)
  assert.deepEqual(await readdir(tmp.dir),[name])
 }
 return {root:tmp.dir,editor,call:server.call,send:desktop.call,unchanged}
}

test('两种 MCP 对并列禁建与只建的理解一致，模型不得补回被禁止的建筑',async t=>{
 const site=citySite(),{call,send,unchanged}=await hosts(t,site)
 const counts={warehouse:0,residential:10,shop:0}
 const prefix='新建河道，从西到东，河宽20，'
 for(const [run,base] of [[call,{area:site.area}],[send,{}]]){
  const {revision}=await run('studio_status')
  const interpret=(suffix,suggestion)=>run('interpret_district',{revision,base,prompt:prefix+suffix,
   ...(suggestion?{reply:JSON.stringify({mode:'plan',counts:suggestion})}:{})})
  for(const suffix of ['别建仓库，只建10栋住宅。','不建仓库和商铺，只建10栋住宅。','保留旧仓库，只新增10栋住宅。']){
   for(const proposal of [undefined,counts]){
    const answer=await interpret(suffix,proposal)
    assert.deepEqual(answer.questions,[])
    assert.deepEqual(answer.spec.counts,counts)
    assert.deepEqual(answer.spec.keepIds,site.keepIds)
   }
   for(const proposal of [{shop:2},{warehouse:6}]){
    const answer=await interpret(suffix,proposal)
    assert.equal(answer.spec,undefined)
    assert.match(answer.questions.join(' '),/模型.*冲突/)
   }
  }
  const conflict=await interpret('不建仓库，但新建三座仓库。')
  assert.equal(conflict.spec,undefined)
  assert.match(conflict.questions.join(' '),/仓库.*冲突/)
  assert.equal((await run('studio_status')).revision,revision)
 }
 await unchanged()
})

test('C5/C6 · 直调、桌面 MCP 待审与独立 MCP 同场逐项一致，分批结果整片确认、撤销和重开',{timeout:120000},async t=>{
 const site=citySite(),ctx=planningContext(site),spec=districtSpec(site.project,site.spec)
 const {editor,call,send,root,unchanged}=await hosts(t,site)
 const before=await call('studio_status'),initial=await send('studio_status')
 const {revision}=before,at=initial.revision
 const reply=JSON.stringify({mode:'plan',style:site.styles.road,counts:site.counts,roadIds:['west','north'],
  keepIds:site.keepIds,city:{hills:12,water:'new',minWidth:12,maxWidth:24,trees:22,walk:true}})
 const request={revision,prompt:cityPrompt,base:{area:site.area,counts:site.counts},reply}
 const editorRequest={...request,revision:at,base:{counts:site.counts}}
 for(const invalid of ['{"mode":"plan","city":{"river":[{"x":3,"z":4}]}}','{"mode":"plan","writeWorld":true}']){
  for(const answer of [await call('interpret_district',{...request,reply:invalid}),await send('interpret_district',{...editorRequest,reply:invalid})]){
   assert.ok(answer.questions.length)
   assert.equal(answer.spec,undefined)
  }
 }
 const serverIntent=await call('interpret_district',request),localIntent=await send('interpret_district',editorRequest)
 assert.deepEqual(withoutRevision(serverIntent),withoutRevision(localIntent))
 assert.deepEqual(serverIntent.spec,spec)
 assert.deepEqual((await send('interpret_district',{revision:at,prompt:cityPrompt})).spec,spec)
 const proposal={revision:at,title:'南汀机厂 · 新河与产业街区',spec:localIntent.spec}
 for(const bad of [{...spec,operations:[]},{...spec,city:{...spec.city,blocks:[]}},
  {...spec,city:{...spec.city,river:Array(65).fill(spec.city.river[0])}}]){
  await assert.rejects(send('submit_district',{...proposal,spec:bad}))
  await assert.rejects(call('plan_district',{revision,...bad}))
 }
 await assert.rejects(send('submit_district',{...proposal,spec:{...spec,area:{...spec.area,minZ:spec.area.minZ-1}}}),/选区/)
 await assert.rejects(send('submit_district',{...proposal,confirm:true}),/confirm/)
 await assert.rejects(send('apply_district',{revision:at,confirm:true}),/Unknown tool/)
 const ticket=await send('submit_district',proposal)
 assert.equal(ticket.status,'pending')
 assert.deepEqual(await send('submit_district',proposal),ticket)
 assert.equal((await send('studio_status')).pending.length,1)
 assert.deepEqual(editor.state.p,site.project)
 assert.equal(editor.submitted.length,0)
 const panel=await editor.review(ticket.proposalId)
 assert.equal(panel.live(),true)
 assert.deepEqual(panel.spec,spec)

 // Exercise all three paths independently, one at a time on one site.
 const direct=await planDistrict(ctx,spec)
 assert.ok(direct.ready,JSON.stringify(direct.issues))
 assert.equal(direct.access.passed,33)
 const expected=parseProject(serialize(districtProject(site.project,direct),initialView()))
 const reference={blocks:stream(expected.objects,design),biomes:stream(expected.objects,emitBiomes)}
 assert.ok(reference.blocks.size>100000&&reference.biomes.size>1000)
 const delegated=await planDistrict(editor.vp,panel.spec)
 assert.ok(delegated.ready,JSON.stringify(delegated.issues))
 assert.deepEqual(delegated.batches,direct.batches)
 assert.deepEqual(delegated.city,direct.city)
 assert.deepEqual(delegated.access,direct.access)
 const desktopProject=districtProject(editor.state.p,delegated)
 assert.throws(()=>panel.confirm(desktopProject,delegated.items[0].id,{...spec.area,maxZ:spec.area.maxZ+1}),/选区/)
 assert.equal(editor.submitted.length,0)
 panel.confirm(desktopProject,delegated.items[0].id,spec.area)
 assert.equal(editor.submitted.length,1)
 assert.equal(panel.live(),false)
 assert.throws(()=>panel.confirm(desktopProject,delegated.items[0].id,spec.area),/变化/)
 const receipt=await send('proposal_status',{proposalId:ticket.proposalId})
 assert.equal(receipt.status,'accepted')
 assert.deepEqual(receipt.acceptedIds,direct.items.map(o=>o.id))
 compareProject(editor.state.p,expected,reference)

 const original=await call('plan_district',{revision,...serverIntent.spec})
 compareReport(original,direct)
 const id={revision,districtId:original.districtId}
 const query={ids:['old-building',...['warehouse','residential','shop'].map(style=>original.buildings.find(o=>o.style===style).id)],
  includePath:true,radius:32}
 const inspection=await call('inspect_district',{...id,...query})
 assert.equal(inspection.scope,'candidate')
 assert.equal(inspection.summary.pass,4)
 assert.ok(inspection.buildings.every(b=>b.path.length>=2))
 const inspected=await auditDistrict(planningContext(site,expected),query,new AbortController().signal)
 assert.deepEqual(inspection.buildings,wire(inspected.buildings))
 const editorAudit=await send('inspect_district',{revision:receipt.revision,...query})
 assert.equal(editorAudit.scope,'draft')
 assert.deepEqual(editorAudit.buildings,inspection.buildings)

 const edit=await call('interpret_district',{...id,prompt:sparse})
 assert.deepEqual(edit.questions,[])
 assert.equal(edit.edit.city.lockIds.length,18)
 const revised=await replanDistrict(ctx,direct,edit.edit)
 const update=await call('replan_district',{...id,edit:edit.edit})
 compareReport(update,revised)
 assert.equal(update.access.passed,30)
 assert.deepEqual(update.placed,{warehouse:18,residential:7,shop:4})
 assert.ok(edit.edit.city.lockIds.every(id=>update.diff.retained.includes(id)))
 const cancelled={revision,districtId:update.districtId}
 assert.equal((await call('cancel_district',cancelled)).cancelled,true)
 await assert.rejects(call('apply_district',{...cancelled,confirm:true}),/过期|取消/)
 await assert.rejects(call('inspect_district',{...cancelled,...query}),/过期|取消/)
 const blocked=await call('replan_district',{...id,edit:{city:{params:{waterY:65}}}})
 assert.equal(blocked.ready,false)
 assert.ok(blocked.issues.some(i=>i.level==='error'&&i.point&&i.id&&i.suggestion))
 await assert.rejects(call('apply_district',{revision,districtId:blocked.districtId,confirm:true}),/未通过/)
 await assert.rejects(call('apply_district',id),/confirm/)
 await assert.rejects(call('apply_district',{...id,confirm:false}),/confirm/)
 assert.deepEqual(await call('studio_status'),before)
 await unchanged()

 // Cancelling a revision and a failed high-water trial do not replace
 // the reviewed original. Apply it once, then exercise the real archive.
 const accepted=await call('apply_district',{...id,confirm:true})
 assert.deepEqual(accepted.objectIds,receipt.acceptedIds)
 assert.equal(accepted.added,direct.items.length)
 assert.equal(accepted.batches,direct.batches.length)
 const after=await call('studio_status')
 assert.equal(after.undo,before.undo+1)
 assert.equal(after.objects,before.objects+direct.items.length)
 assert.equal(after.pendingPatches,0)
 await assert.rejects(call('apply_district',{...id,confirm:true}),/Stale/)
 await assert.rejects(call('apply_district',{...id,revision:after.revision,confirm:true}),/过期/)
 const undo=await call('manage_design',{action:'undo',revision:after.revision})
 assert.equal(undo.undo,before.undo)
 assert.equal(undo.objects,before.objects)
 assert.equal(undo.redo,1)
 const redo=await call('manage_design',{action:'redo',revision:undo.revision})
 assert.equal(redo.objects,after.objects)
 assert.equal(redo.redo,0)
 await unchanged()
 const saved=await call('save_project',{revision:redo.revision,path:'joint.mcs'})
 assert.equal(saved.format,'mc-map-studio-4')
 const data=gunzipSync(await readFile(join(root,saved.path))).toString('utf8')
 assert.ok(!data.includes(original.districtId)&&!data.includes(ticket.proposalId))
 assert.doesNotMatch(data,/"(?:reviewKey|evidence|lockAreas|districtId|proposalId)":/)
 compareProject(parseProject(data),expected,reference)
 const opened=await call('open_project',{mode:'open',path:saved.path,revision:saved.revision})
 assert.equal(opened.objects,after.objects)
 assert.equal(opened.zones,before.zones)
 const reopened=await call('inspect_district',{revision:opened.revision,...query})
 assert.equal(reopened.scope,'draft')
 assert.deepEqual(reopened.buildings,inspection.buildings)
 const {cityPlans}=await call('studio_status',{})
 assert.equal(cityPlans.length,1)
 const [{area,revisit}]=cityPlans
 const retry=await call('plan_district',{revision:opened.revision,area,revisit})
 assert(retry.ready,JSON.stringify(retry.issues))
 assert.equal(retry.diff.changed.length,0)
 const renewed=await call('apply_district',{revision:opened.revision,districtId:retry.districtId,confirm:true})
 assert.equal(renewed.added,0)
 assert.equal(renewed.removed,0)
 assert.equal(renewed.reviewed,accepted.added)
 assert.equal((await call('studio_status',{})).objects,opened.objects)
 assert.equal(gunzipSync(await readFile(join(root,saved.path))).toString('utf8'),data)
 assert.deepEqual((await readdir(root)).sort(),['joint.mcs','site.mcs'])
 assert.equal(await readFile(join(root,'site.mcs'),'utf8'),serialize(site.project,initialView()))
 t.diagnostic('三端比对 '+accepted.added+' 个新增对象，'+reference.blocks.size+' 次方块写入，'+reference.biomes.size+' 次群系写入')
})

test('C6 · 桌面提案被拒绝、工程变化或选区改变后均不得发布',async t=>{
 const site=citySite(),editor=await districtEditor(site,initialView())
 const {call,close}=await districtClient(desktopTools,editor.dispatch)
 t.after(()=>{close();editor.close()})
 for(const reason of ['decline','project','selection']){
  const {revision}=await call('studio_status')
  const {proposalId}=await call('submit_district',{revision,title:'待审方案',spec:site.spec})
  const view=await editor.review(proposalId)
  if(reason==='decline')await editor.decline(proposalId)
  if(reason==='project')editor.state.version++
  if(reason==='selection')editor.state.area.maxX--
  assert.equal(view.live(),false)
  assert.equal((await call('proposal_status',{proposalId})).status,reason==='decline'?'declined':'stale')
  assert.throws(()=>view.confirm(editor.state.p,'old-building',site.area),/变化/)
  assert.equal(editor.submitted.length,0)
  assert.deepEqual(editor.state.p,site.project)
  assert.deepEqual((await call('studio_status')).pending,[])
 }
})
