import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFile,readFile,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {temporary} from '../world/test/fixtures.cjs'
import {tools} from '../mcp/tools.cjs'
import {tools as desktopTools} from '../mcp/editor-tools.cjs'
import {bundle} from './bundle.mjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'
import {estateSite} from './fixtures/estate.mjs'

const {createSession,serialize,initialView,planDistrict,districtProject}=bundle(`
 export {createSession} from './mcp/session'
 export {serialize,initialView} from './src/model'
 export {planDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
`)
const operations=[{type:'structure.add',x:0,y:65,z:35,boxes:[[-3,0,0,3,2,0,'minecraft:bricks']]}]
const query={mode:'estateExit',estateKey:'qingyin-01'}

test('B04 · MCP 两端按锚点得到相同的固定院界和门位，试算无写入',async t=>{
 const {project,spec}=estateSite(),view=initialView(),temp=await temporary()
 let session,editor,cli,desktop
 t.after(async()=>{
  desktop?.close();editor?.close();cli?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 await writeFile(join(temp.dir,'site.mcs'),serialize(project,view))
 session=await createSession({root:temp.dir,project:'site.mcs'})
 cli=await districtClient(tools,session.call)
 editor=await districtEditor({project,area:spec.area},view)
 desktop=await districtClient(desktopTools,editor.dispatch)
 const {boundary,...estate}=spec.estate
 delete estate.gates[0].offset
 const request={...spec,estate:{...estate,anchor:{x:0,z:0}}}
 const {revision}=await cli.call('studio_status')
 const preview=await cli.call('plan_district',{revision,...request})
 assert.ok(preview.ready,JSON.stringify(preview.issues))
 assert.deepEqual(preview.spec.estate.boundary,boundary)
 assert.equal(preview.spec.estate.anchor,undefined)
 const at=(await desktop.call('studio_status')).revision
 const ticket=await desktop.call('submit_district',{revision:at,spec:request,title:'锚点试选'})
 const panel=await editor.review(ticket.proposalId)
 assert.deepEqual(panel.spec,preview.spec)
 assert.deepEqual(editor.submitted,[])
 assert.equal((await cli.call('studio_status')).revision,revision)
})

test('R2 · 两端拒绝普通封门和单栋改高，例外只绑定获批候选，重开后可修复、回退、局部重算并导出',async t=>{
 const {project,spec,ctx}=estateSite(),view=initialView(),temp=await temporary()
 let session,editor,cli,desktop
 t.after(async()=>{
  desktop?.close();editor?.close();cli?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 const c=await planDistrict(ctx,spec),p=districtProject(project,c),r=p.estates[0]
 const path=join(temp.dir,'homes.mcs'),original=serialize(p,view)
 await writeFile(path,original,{flag:'wx'})
 session=await createSession({root:temp.dir,project:'homes.mcs'})
 cli=await districtClient(tools,session.call)
 editor=await districtEditor({project:p,area:spec.area},view)
 desktop=await districtClient(desktopTools,editor.dispatch)
 const status=()=>cli.call('studio_status')
 const {revision:start}=await status()
 let revision=start
 const send=async(name,args={})=>{
  const result=await cli.call(name,{revision,...args})
  revision=result.revision
  return result
 }
 const access=async()=> (await send('inspect_district',query)).access
 const manage=(action,ids)=>send('manage_design',{action,ids})
 const edit=plinthHeight=>[{type:'edit',id:r.groups[0][0],set:{entranceDesign:{plinthHeight}}}]
 for(const host of [cli,desktop]){
  const {revision}=await host.call('studio_status')
  for(const height of [0,1]){
   const trial=await host.call('validate_design',{revision,operations:edit(height)})
   assert.equal(trial.valid,false)
   assert.equal(trial.planId,undefined)
   assert.match(trial.issues.join(),/局部重算.*单栋台基/)
   assert.equal(trial.districtAudit.estateRoads.issues[0].code,'ESTATE_GEOMETRY')
  }
  const trial=await host.call('validate_design',{revision,operations})
  assert.equal(trial.valid,false)
  const issue=trial.districtAudit.estateRoads.issues[0]
  assert.equal(issue.code,'NO_ESTATE_EXIT')
  assert.equal(issue.gateKey,'south-main')
  assert.deepEqual(issue.point,{x:-3,y:65,z:35})
  assert.equal((await host.call('studio_status')).revision,revision)
 }
 const title='有意设封挡',rev=(await desktop.call('studio_status')).revision
 const submit=(ops,requestEstateClosure)=>desktop.call('submit_design',{revision:rev,title,operations:ops,requestEstateClosure})
 await assert.rejects(submit(operations),/院门/)
 await assert.rejects(submit(edit(1),true),/单栋台基/)
 const pending=await submit(operations,true)
 assert.equal(pending.status,'pending')
 assert.equal((await desktop.call('studio_status')).revision,rev)
 assert.deepEqual(editor.submitted,[])
 await editor.decline(pending.proposalId)

 assert.equal((await send('apply_design',{operations:edit(1)})).applied,false)
 assert.equal((await send('apply_design',{operations})).applied,false)
 await assert.rejects(send('apply_design',{operations,confirmEstateClosure:true}),/planId/)
 await assert.rejects(manage('remove',[r.wallIds[0]]),/围墙/)
 for(const dryRun of [true,false]){
  await assert.rejects(send('edit_selection',{action:'fill',state:'minecraft:bricks',dryRun,
   area:{minX:-3,maxX:3,minY:65,maxY:67,minZ:35,maxZ:35}}),/院门/)
 }
 const trial=await send('validate_design',{operations})
 const {planId}=trial
 assert.ok(planId&&trial.requiresEstateClosureConfirmation)
 assert.equal((await send('inspect_district',{...query,planId})).access.failed,6)
 assert.equal((await send('apply_design',{planId})).applied,false)
 await assert.rejects(manage('undo'),/Nothing to undo/)
 assert.equal((await access()).passed,6)
 assert.equal((await status()).revision,start)
 const closed=await send('apply_design',{planId,confirmEstateClosure:true})
 assert.ok(closed.applied)
 assert.equal((await access()).failed,6)
 await assert.rejects(send('apply_design',{planId,confirmEstateClosure:true}),/expired/)
 await assert.rejects(send('save_project'),/首次保存待修复/)
 await send('save_project',{path:'closed.mcs'})
 await send('open_project',{mode:'open',path:'closed.mcs'})
 assert.equal((await status()).estates[0].pendingClosure,true)
 await manage('remove',closed.ids)
 assert.equal((await access()).passed,6)
 assert.equal((await status()).estates[0].pendingClosure,undefined)
 assert.match((await manage('undo')).historyWarning,/院门/)
 assert.equal((await status()).estates[0].pendingClosure,true)
 assert.equal((await access()).failed,6)
 await manage('redo')
 assert.equal((await access()).passed,6)
 const [{area,revisit,pendingClosure}]=(await status()).estates
 assert.equal(pendingClosure,undefined)
 const again=await send('plan_district',{area,revisit})
 assert.ok(again.ready,JSON.stringify(again.issues))
 const revised=await send('replan_district',{districtId:again.districtId,edit:{estate:{home:1,plinthHeight:1}}})
 assert.ok(revised.ready,JSON.stringify(revised.issues))
 await send('apply_district',{districtId:revised.districtId,confirm:true})
 assert.equal((await access()).passed,6)
 await send('save_project',{path:'repaired.mcs'})
 const result=await send('export_design',{format:'world',path:'repaired',spawn:{x:0,z:14}})
 assert.ok(result.valid,JSON.stringify(result.issues))
 assert.ok((await stat(join(temp.dir,'repaired','level.dat'))).size>0)
 assert.equal(await readFile(path,'utf8'),original)
})
