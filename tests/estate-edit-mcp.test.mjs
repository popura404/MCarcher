import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,readdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {temporary} from '../world/test/fixtures.cjs'
import {tools} from '../mcp/tools.cjs'
import {tools as desktopTools} from '../mcp/editor-tools.cjs'
import {bundle} from './bundle.mjs'
import {districtClient,districtEditor,wire} from './fixtures/city-mcp.mjs'
import {estateSite,context} from './fixtures/estate.mjs'

const {planDistrict,replanDistrict,districtSpec,estateLayout,stageBatches,districtProject,
 createSession,serialize,parseProject,initialView,makeBuilding,compile}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtSpec} from './src/urban/spec'
 export {estateLayout} from './src/estate/layout'
 export {stageBatches,districtProject} from './src/urban/stage'
 export {createSession} from './mcp/session'
 export {initialView,serialize,parseProject} from './src/model'
 export {makeBuilding} from './engine/index.ts'
 export {compile} from './src/compile-worker'
`)

const save=p=>serialize(p,initialView())
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))

test('T01 · 第二批超限、末栋梯脚越界和中途取消均不能泄漏首批结果',async()=>{
 const {ctx,project,spec,road}=estateSite(32)
 const normalized=districtSpec(project,spec),{items}=estateLayout(normalized,64,road)
 const before=save(project),order=project.objects.slice()
 const building=(id,x,z,width,floors)=>makeBuilding(id,x,66,z,{style:'residential',width,depth:width,floors,
  entranceDesign:{plinthHeight:2}})
 const large=building('oversized',-64,-64,128,18)
 const last=building('outside-porch',-10,spec.area.maxZ-16,17,6)
 for(const [raw,expected,reason] of [
  [[...items.slice(0,32),large,...items.slice(32)],3,/第 2 批.*100 万/],
  [[...items,last],2,/第 2 批.*入口.*落脚点/]
 ]){
  const issues=[],steps=[]
  const draft=await stageBatches(ctx,normalized,raw,issues,{onProgress:(_,i,n)=>steps.push([i,n])})
  assert.deepEqual(steps,[[0,expected],[1,expected]])
  assert.deepEqual(draft,{items:[],ids:{},batches:[]})
  assert.match(issues.find(i=>i.level==='error').message,reason)
  assert.equal(save(project),before)
 }
 const a=new AbortController()
 await assert.rejects(stageBatches(ctx,normalized,items,[],{signal:a.signal,onProgress:(_,i)=>{
  if(i===1)a.abort()
 }}),{name:'AbortError'})
 assert.equal(save(project),before)
 assert.deepEqual(project.objects,order)
 assert.equal(project.objects[0],road)
})

function result(c){
 const buildings=c.buildings??c.items.filter(o=>o.kind==='building')
 return wire({spec:c.spec,ready:c.ready,metrics:c.estate?.metrics,
  errors:c.issues.filter(i=>i.level==='error').map(({code,message})=>({code,message})),
  batches:c.batches.map(b=>b.ids.length),groups:(c.estate?.groups??c.estate?.record.groups)?.map(g=>g.length),
  buildings:buildings.map(({x,y,z,width,depth,rotation,floors})=>[x,y,z,width,depth,rotation,floors]),
  access:c.access.buildings.map(({status,target,roadId,distance})=>[status,target,roadId,distance])})
}

test('T05 · 同一原址的直调、桌面审批与独立 MCP 对比增减、单楼台基、失败原因与过期票据',async t=>{
 const site=estateSite(),initial=await planDistrict(site.ctx,site.spec)
 ready(initial)
 let project=districtProject(site.project,initial)
 const area=site.spec.area,spec={area,revisit:initial.ids['home-1']}
 const temp=await temporary(),file=join(temp.dir,'before.mcs'),before=save(project)
 let session,cli,desktop,editor
 t.after(async()=>{
  desktop?.close();editor?.close();cli?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 await writeFile(file,before,{flag:'wx'})
 session=await createSession({root:temp.dir,project:'before.mcs'})
 cli=await districtClient(tools,session.call)
 editor=await districtEditor({project,area},initialView())
 desktop=await districtClient(desktopTools,editor.dispatch)
 const status=()=>cli.call('studio_status')
 let revision=(await status()).revision
 async function send(name,args){
  const r=await cli.call(name,{revision,...args})
  revision=r.revision
  return r
 }
 async function panel(){
  const {revision}=await desktop.call('studio_status')
  const ticket=await desktop.call('submit_district',{spec,revision,title:'重勘原院'})
  assert.equal(ticket.status,'pending')
  return editor.review(ticket.proposalId)
 }
 // Desktop tickets delegate local adjustments to the review panel.
 // They cannot grant the client write access to a saved estate.
 const stale=await panel()
 editor.state.area={...area,maxX:area.maxX-1}
 assert.equal(stale.live(),false)
 assert.throws(()=>stale.confirm(project,spec.revisit,area),/选区/)
 assert.equal(editor.submitted.length,0)
 editor.state.area={...area}
 for(const estate of [{count:32},{count:9,crowding:75},{home:9,plinthHeight:4},{count:6,crowding:45}]){
  const old=await status(),submitted=editor.submitted.length,view=await panel()
  const ctx=context(project),here=await planDistrict(ctx,spec)
  const local=await planDistrict(editor.vp,view.spec),server=await send('plan_district',spec)
  ready(here);ready(local);ready(server)
  const edit={estate}
  const next=await replanDistrict(ctx,here,edit),offer=await replanDistrict(editor.vp,local,edit)
  const review=await send('replan_district',{districtId:server.districtId,edit})
  assert.deepEqual(result(review),result(next))
  assert.deepEqual(result(offer),result(next))
  assert.deepEqual(await status(),old)
  assert.equal(editor.submitted.length,submitted)
  assert.equal(await readFile(file,'utf8'),before)
  const apply=()=>send('apply_district',{districtId:review.districtId,confirm:true})
  if(estate.count===32){
   assert.ok(!next.ready&&next.issues.some(i=>i.code==='ESTATE_SITE'))
   assert.throws(()=>districtProject(editor.state.p,offer))
   await assert.rejects(apply(),/未通过/)
   await assert.rejects(send('manage_design',{action:'undo'}),/Nothing to undo/)
   await assert.rejects(send('manage_design',{action:'redo'}),/Nothing to redo/)
   assert.deepEqual(await status(),old)
   continue
  }
  ready(next)
  const n=next.spec.counts.residential
  const inspection=await send('inspect_district',{mode:'estateExit',estateKey:next.spec.estate.key,districtId:review.districtId})
  assert.equal(inspection.access.passed,n)
  const changed=districtProject(editor.state.p,offer)
  view.confirm(changed,spec.revisit,area)
  assert.equal(editor.submitted.length,submitted+1)
  const approved=await apply()
  assert.equal(approved.added,next.diff.added.length)
  assert.equal(approved.removed,next.diff.removed.length)
  project=districtProject(project,next)
  assert.equal((await status()).estates[0].counts.residential,n)
  assert.equal((await desktop.call('studio_status')).estates[0].counts.residential,n)
  await assert.rejects(apply(),/过期/)
  await send('manage_design',{action:'undo'})
  assert.deepEqual((await status()).estates,old.estates)
  await send('manage_design',{action:'redo'})
  assert.equal((await status()).estates[0].counts.residential,n)
 }
 const saved=await send('save_project',{path:'after.mcs'})
 const after=parseProject(gunzipSync(await readFile(join(temp.dir,saved.path))).toString('utf8'))
 for(const p of [after,editor.state.p,project]){
  assert.deepEqual(p.objects.map(o=>o.id),[site.road.id,...initial.items.map(o=>o.id)])
  assert.deepEqual(p.estates[0].groups,initial.estate.record.groups)
  assert.equal(p.estates[0].spec.estate.plinths,undefined)
 }
 assert.equal(await readFile(file,'utf8'),before)
 assert.deepEqual((await readdir(temp.dir)).sort(),['after.mcs','before.mcs'])
})

test('T06 · 大院通过逐门复核后，超限单补丁仍须明确报错且可按区导出',async()=>{
 const {ctx,project,spec}=estateSite(32)
 spec.estate.building={floors:12}
 const c=await planDistrict(ctx,spec)
 ready(c)
 assert.equal(c.access.passed,32)
 assert.ok(c.issues.some(i=>i.code==='PATCH_REVIEW'))
 const p=districtProject(project,c),before=save(p)
 const query={op:'patch',items:p.objects,old:[],zones:[]}
 await assert.rejects(compile(query),/单包超过 50 万处修改.*分批/)
 const part=await compile({...query,area:{...spec.area,maxZ:-1}})
 assert.ok(part.count>0&&part.count<=500000)
 assert.deepEqual(part.problems,[])
 assert.equal(save(p),before)
})
