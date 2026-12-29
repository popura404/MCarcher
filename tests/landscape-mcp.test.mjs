import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {tools} from '../mcp/tools.cjs'
import {tools as editorTools} from '../mcp/editor-tools.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {bundle} from './bundle.mjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'
import {medianSite} from './fixtures/median.mjs'
import {parkSite} from './fixtures/park.mjs'
import {waterfrontSite} from './fixtures/waterfront.mjs'

const {createSession,serialize,parseProject,initialView,planDistrict,districtProject}=bundle(`
 export {createSession} from './mcp/session'
 export {serialize,parseProject,initialView} from './src/model'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
`)
const publicLinks=links=>links.map(({key,id})=>({key,id}))
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))

for(const [title,site] of [['中央隔离带',medianSite],['公园',parkSite],['滨水',waterfrontSite]]){
 test(title+' · 两端 MCP 先审后用，候选撤销、历史、旧工程另存与原位重算',async t=>{
  const {project,area,landscape}=await site(),view=initialView(),temp=await temporary()
  let cli,editor,host,session
  t.after(async()=>{
   cli?.close();host?.close();editor?.close()
   try{await session?.close()}finally{await temp.cleanup()}
  })
  const path=join(temp.dir,'site.mcs'),before=serialize(project,view)
  await writeFile(path,before,{flag:'wx'})
  session=await createSession({root:temp.dir,project:'site.mcs'})
  cli=await districtClient(tools,session.call)
  editor=await districtEditor({project,area},view)
  host=await districtClient(editorTools,editor.dispatch)
  const status=()=>cli.call('studio_status')
  const original=await status(),at=(await host.call('studio_status')).revision
  let revision=original.revision
  const send=async(name,args={})=>{
   const answer=await cli.call(name,{revision,...args})
   revision=answer.revision
   return answer
  }
  const submit=spec=>host.call('submit_district',{title,spec,revision:at})
  const invalid={area,landscape:{...landscape,items:[]}}
  await assert.rejects(submit(invalid))
  await assert.rejects(send('plan_district',invalid))
  const spec={area,landscape},ticket=await submit(spec)
  assert.equal(ticket.status,'pending')
  assert.equal((await submit(spec)).proposalId,ticket.proposalId)
  const panel=await editor.review(ticket.proposalId)
  const local=await planDistrict(editor.vp,panel.spec)
  const preview=await send('plan_district',spec)
  ready(local);ready(preview)
  assert.deepEqual(preview.spec.landscape,landscape)
  assert.deepEqual(local.spec.landscape,landscape)
  const {districtId,landscape:report}=preview
  for(const key of ['trees','shrubs','paths','furniture','target','skippedCount'])
   assert.equal(report[key],local.landscape[key],key)
  assert.ok(report.trees>0)
  if(landscape.kind==='park')assert.ok(report.paths>0&&report.width.passed)
  // Session object IDs are private to a draft. Compare stable slots.
  assert.deepEqual(report.objects.map(o=>o.key),local.landscape.record.links.map(l=>l.key))
  assert.doesNotMatch(JSON.stringify(report),/"(?:digest|template|blocks|record|reviewKey)":/)
  assert.equal(editor.submitted.length,0)
  assert.equal(serialize(editor.state.p,view),before)
  await assert.rejects(send('apply_district',{districtId,confirm:false}),/confirm/)
  await assert.rejects(send('replan_district',{districtId,edit:{landscape:{targetId:'another'}}}))
  const edit=await send('replan_district',{districtId,edit:{landscape:{density:40,minimumTrees:0}}})
  ready(edit)
  assert.equal(edit.spec.landscape.density,40)
  assert.ok(edit.landscape.trees<report.trees)
  await send('cancel_district',{districtId:edit.districtId})
  await assert.rejects(send('apply_district',{districtId:edit.districtId,confirm:true}),/过期|取消/)
  assert.deepEqual(await status(),original)
  assert.deepEqual(await readdir(temp.dir),['site.mcs'])

  panel.confirm(districtProject(editor.state.p,local),local.items[0].id,area)
  assert.equal(editor.submitted.length,1)
  assert.equal(panel.live(),false)
  assert.equal((await host.call('proposal_status',{proposalId:ticket.proposalId})).status,'accepted')
  const desktop=(await host.call('studio_status')).landscapes
  assert.deepEqual(desktop,[{area,landscape,objects:report.objects.length}])
  const applied=await send('apply_district',{districtId,confirm:true})
  assert.equal(applied.added,report.objects.length)
  assert.deepEqual(new Set(applied.objectIds),new Set(report.objects.map(o=>o.id)))
  assert.deepEqual((await status()).landscapes,desktop)
  await assert.rejects(send('save_project'),/首次保存公共绿化/)
  assert.equal(await readFile(path,'utf8'),before)
  await send('manage_design',{action:'undo'})
  const undone=await status()
  assert.equal(undone.objects,original.objects)
  assert.equal(undone.landscapes,undefined)
  assert.equal(undone.redo,1)
  await send('manage_design',{action:'redo'})
  assert.deepEqual((await status()).landscapes,desktop)
  const saved=await send('save_project',{path:'green.mcs'})
  const data=gunzipSync(await readFile(join(temp.dir,saved.path))).toString('utf8')
  assert.doesNotMatch(data,/"(?:reviewKey|districtId|proposalId|evidence|revisionToken)":/)
  assert.ok(!data.includes(districtId)&&!data.includes(ticket.proposalId)&&!data.includes('.anvil-fixture-'))
  const disk=parseProject(data)
  assert.deepEqual(publicLinks(disk.landscapes[0].links),report.objects)
  const ids=new Set(disk.objects.filter(o=>o.kind==='prefab').map(o=>o.id))
  assert.deepEqual(ids,new Set(applied.objectIds))
  for(const patch of [{id:landscape.targetId},{id:report.objects[1].id},{digest:''},{key:'../outside'}]){
   const doc=JSON.parse(data)
   Object.assign(doc.landscapes[0].links[0],patch)
   assert.throws(()=>parseProject(JSON.stringify(doc)),/绿化/)
  }
  await send('open_project',{mode:'open',path:saved.path})
  const reopened=await status()
  assert.deepEqual(reopened.landscapes,desktop)
  assert.equal(reopened.undo,0)
  const [record]=reopened.landscapes
  const again=await send('plan_district',{area:record.area,landscape:record.landscape})
  ready(again)
  assert.deepEqual(again.batches,[])
  assert.deepEqual(again.landscape.objects,report.objects)

  // Clearing an approved site may have only removals and zero writes.
  // Park paving must remain attached to the original public sidewalk.
  const clear=await send('replan_district',{districtId:again.districtId,
   edit:{landscape:{density:0,minimumTrees:0,furniture:false}}})
  ready(clear)
  const paving=report.objects.filter(o=>o.key.startsWith('path-'))
  assert.deepEqual(clear.landscape.objects,paving)
  const cleared=await send('apply_district',{districtId:clear.districtId,confirm:true})
  assert.equal(cleared.added,0)
  assert.equal(cleared.removed,ids.size-paving.length)
  assert.equal((await status()).objects,original.objects+paving.length)
  await send('manage_design',{action:'undo'})
  assert.deepEqual((await status()).landscapes,desktop)
  assert.equal(await readFile(path,'utf8'),before)
  assert.deepEqual((await readdir(temp.dir)).sort(),['green.mcs','site.mcs'])
 })
}
