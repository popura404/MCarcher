import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {temporary} from '../world/test/fixtures.cjs'
import {tools} from '../mcp/tools.cjs'
import {tools as desktopTools} from '../mcp/editor-tools.cjs'
import {bundle} from './bundle.mjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'
import {estateSite} from './fixtures/estate.mjs'

const {createSession,serialize,initialView,parseProject,planDistrict,districtProject,makeBuilding,fresh}=bundle(`
 export {createSession} from './mcp/session'
 export {serialize,initialView,parseProject,fresh} from './src/model'
 export {makeBuilding} from './engine/index.ts'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
`)

test('T04 · 旧工程仅给单栋住宅开启台基与入口，独立 MCP 拒绝覆盖，另存重开后可继续保存',async t=>{
 const temp=await temporary(),file='home.mcs',path=join(temp.dir,file)
 let session,cli
 t.after(async()=>{
  cli?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 const home=makeBuilding('home',-8,64,-10,{style:'residential',width:17,depth:17,floors:6})
 const legacy=serialize({...fresh(),objects:[home]},initialView())
 assert.ok(!legacy.includes('entranceDesign'))
 await writeFile(path,legacy,{flag:'wx'})
 session=await createSession({root:temp.dir,project:file})
 cli=await districtClient(tools,session.call)
 let {revision}=await cli.call('studio_status')
 const send=async(name,args={})=>{
  const answer=await cli.call(name,{revision,...args})
  revision=answer.revision
  return answer
 }
 const edit=plinthHeight=>send('apply_design',{operations:[
  {type:'edit',id:home.id,set:{entranceDesign:{plinthHeight}}}
 ]})
 await edit(2)
 for(const args of [{},{path:file}]){
  await assert.rejects(send('save_project',args),/首次保存台基与入口/)
  assert.equal(await readFile(path,'utf8'),legacy)
  assert.deepEqual(await readdir(temp.dir),[file])
 }
 const copy='entry.mcs'
 const read=async height=>{
  const p=parseProject(gunzipSync(await readFile(join(temp.dir,copy))).toString('utf8'))
  assert.equal(p.format,JSON.parse(legacy).format)
  assert.equal(p.estates,undefined)
  assert.deepEqual(p.objects.map(o=>o.id),[home.id])
  assert.equal(p.objects[0].entranceDesign.base.plinthHeight,height)
  assert.equal(p.objects[0].y,64+height)
 }
 await send('save_project',{path:copy})
 await read(2)
 await send('open_project',{mode:'open',path:copy})
 await edit(1)
 await send('save_project')
 await read(1)
 assert.equal(await readFile(path,'utf8'),legacy)
 assert.deepEqual((await readdir(temp.dir)).sort(),[copy,file])
})

test('T02/T04/T05 · 两端 MCP 统一试算，拒绝提前写入，首次另存、撤销、重做、重开与原址移门',async t=>{
 const {project,spec,ctx}=estateSite(),view=initialView(),temp=await temporary()
 let session,editor,cli,desktop
 t.after(async()=>{
  desktop?.close();editor?.close();cli?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 const legacy=serialize(project,view),path=join(temp.dir,'site.mcs')
 await writeFile(path,legacy,{flag:'wx'})
 session=await createSession({root:temp.dir,project:'site.mcs'})
 cli=await districtClient(tools,session.call)
 editor=await districtEditor({project,area:spec.area},view)
 desktop=await districtClient(desktopTools,editor.dispatch)
 const status=()=>cli.call('studio_status')
 const initial=await status()
 let revision=initial.revision
 const send=async(name,args={})=>{
  const answer=await cli.call(name,{revision,...args})
  revision=answer.revision
  return answer
 }
 const {revision:at}=await desktop.call('studio_status')
 const title='六栋住宅共院'
 const ticket=await desktop.call('submit_district',{title,spec,revision:at})
 assert.equal(ticket.status,'pending')
 assert.equal(editor.submitted.length,0)
 const panel=await editor.review(ticket.proposalId)
 const fromEditor=await planDistrict(editor.vp,panel.spec),direct=await planDistrict(ctx,spec)
 const preview=await send('plan_district',spec)
 assert.ok(fromEditor.ready&&direct.ready&&preview.ready,JSON.stringify(preview.issues))
 assert.deepEqual(fromEditor.spec,direct.spec)
 assert.deepEqual(preview.spec,direct.spec)
 assert.deepEqual(preview.estate.metrics,direct.estate.metrics)
 assert.deepEqual(preview.access.buildings.map(b=>b.distance),fromEditor.access.buildings.map(b=>b.distance))
 assert.deepEqual(preview.access.buildings.map(b=>b.distance),direct.access.buildings.map(b=>b.distance))
 assert.deepEqual(editor.state.p,project)
 panel.confirm(districtProject(editor.state.p,fromEditor),fromEditor.items[0].id,spec.area)
 assert.equal(editor.submitted.length,1)
 assert.equal((await desktop.call('studio_status')).estates[0].counts.residential,6)
 assert.equal(panel.live(),false)
 const {districtId}=preview
 await assert.rejects(send('apply_district',{districtId,confirm:false}),/confirm/)
 const other=await send('replan_district',{districtId,edit:{estate:{gateOffset:56}}})
 assert.equal(other.ready,true)
 assert.equal(other.diff.changed.length,2)
 await send('cancel_district',{districtId:other.districtId})
 await assert.rejects(send('apply_district',{districtId:other.districtId,confirm:true}),/过期|取消/)
 assert.deepEqual(await status(),initial)
 const applied=await send('apply_district',{districtId,confirm:true})
 assert.equal(applied.added,12)
 await assert.rejects(send('save_project',{}),/首次保存住宅小区/)
 assert.equal(await readFile(path,'utf8'),legacy)
 const undo=await send('manage_design',{action:'undo'})
 assert.equal(undo.objects,1)
 assert.equal((await status()).estates,undefined)
 const redo=await send('manage_design',{action:'redo'})
 assert.equal(redo.objects,13)
 const saved=await send('save_project',{path:'court.mcs'})
 const bytes=await readFile(join(temp.dir,saved.path))
 const data=gunzipSync(bytes).toString('utf8')
 assert.ok(!data.includes(ticket.proposalId)&&!data.includes(districtId))
 assert.doesNotMatch(data,/"(?:reviewKey|evidence|districtId|proposalId|pathTruncated)":/)
 await send('open_project',{mode:'open',path:saved.path})
 const [{area,revisit}]=(await status()).estates
 const again=await send('plan_district',{area,revisit})
 assert.ok(again.ready)
 assert.equal(again.batches.length,0)
 const move=await send('replan_district',{districtId:again.districtId,edit:{estate:{gateOffset:56}}})
 assert.equal(move.access.passed,6)
 assert.equal(move.batches.length,1)
 assert.deepEqual(move.diff.changed,move.batches[0].ids)
 const result=await send('apply_district',{districtId:move.districtId,confirm:true})
 assert.equal(result.added+result.removed,0)
 const offset=async()=>(await status()).estates[0].estate.gates[0].offset
 assert.equal(await offset(),56)
 await send('manage_design',{action:'undo'})
 assert.equal(await offset(),48)
 await send('manage_design',{action:'redo'})
 assert.equal(await offset(),56)
 await send('save_project',{path:'moved.mcs'})
 const read=parseProject(gunzipSync(await readFile(join(temp.dir,'moved.mcs'))).toString('utf8'))
 assert.deepEqual(read.objects.slice(1).map(o=>o.id),applied.objectIds)
 assert.deepEqual(read.estates[0].target,{x:8,y:65,z:40})
 assert.equal(await readFile(path,'utf8'),legacy)
 assert.deepEqual(await readFile(join(temp.dir,saved.path)),bytes)
 assert.deepEqual((await readdir(temp.dir)).sort(),['court.mcs','moved.mcs','site.mcs'])
})
