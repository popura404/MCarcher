import test from 'node:test'
import assert from 'node:assert/strict'
import {readdir,writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {tools} from '../mcp/tools.cjs'
import {check} from '../mcp/protocol.cjs'
import {temporary} from '../world/test/fixtures.cjs'
import {bundle} from './bundle.mjs'
import {flatSite,planningContext} from './fixtures/planning.mjs'
import {planningWorld} from './fixtures/planning-world.mjs'

const {createSession,initialView,serialize,parseProject,planDistrict}=bundle(`
 export {createSession} from './mcp/session'
 export {initialView,serialize,parseProject} from './src/model'
 export {planDistrict} from './src/urban/plan'
`)
const schema=name=>tools.find(t=>t.name===name).inputSchema
const signal=new AbortController().signal
const request=({area,connections,seed,counts})=>({area,connections,seed,counts})
const makeClient=session=>async(name,args={},s=signal)=>{
 check(args,schema(name))
 return session.call(name,args,s)
}

test('街区 MCP 只接受规划参数，禁用坐标方块、路径或隐式确认',()=>{
 const valid={...request(flatSite()),revision:'r',keepIds:[],noBuild:[],excludedLotIds:[]}
 check(valid,schema('plan_district'))
 for(const patch of [{blocks:[]},{operations:[]},{worldPath:'other'},{confirm:true},{counts:{house:2}},
   {area:{minX:1}},{connections:[{x:1,y:1}]},{connections:Array(9).fill({x:1,y:1,z:1})},{mainWidth:0}])
  assert.throws(()=>check({...valid,...patch},schema('plan_district')))
 for(const confirm of [false,undefined,null,1,'true'])assert.throws(()=>check({revision:'r',districtId:'d',confirm},schema('apply_district')))
})

test('独立服务重新打开临时 Anvil 世界，底图更改后确认失败，无草稿、文件或撤销残留',async t=>{
 const site=await planningWorld(t)
 const session=await createSession({root:site.root,world:'base'})
 const call=makeClient(session)
 try{
  const {revision}=await call('studio_status')
  const args={revision,area:site.area,connections:site.connections,counts:{},spacing:0}
  const c=await call('plan_district',args)
  assert.ok(c.ready,JSON.stringify(c.issues))
  assert.equal(c.survey.water,1)
  assert.equal(c.survey.unknown,0)
  const action={revision,districtId:c.districtId,confirm:true}
  await site.replace()
  await assert.rejects(call('apply_district',action),/底图区块/)
  await assert.rejects(call('apply_district',action),/过期/)
  const state=await call('studio_status')
  assert.equal(state.revision,revision)
  assert.equal(state.dirty,false)
  assert.deepEqual([state.objects,state.undo,state.redo,state.pendingPatches],[0,0,0,0])
  assert.deepEqual((await readdir(site.root)).sort(),['base','changed'])
  const retry=await call('plan_district',args)
  assert.ok(retry.ready,JSON.stringify(retry.issues))
  const updated=await call('apply_district',{...action,districtId:retry.districtId})
  assert.ok(updated.applied)
  assert.equal((await call('studio_status')).pendingPatches,0)
 }finally{await session.close()}
})

test('草稿改变、候选过期、前后查询互不影响，失败或取消时不提交',async t=>{
 const tmp=await temporary()
 const session=await createSession({root:tmp.dir})
 t.after(async()=>{await session.close();await tmp.cleanup()})
 const call=makeClient(session),before=await call('studio_status')
 const {revision}=before
 const req={...request(flatSite()),revision,spacing:0,counts:{}}
 await assert.rejects(call('plan_district',req,AbortSignal.abort()),{name:'AbortError'})
 const blocked=await call('plan_district',{...req,noBuild:[req.area]})
 assert.equal(blocked.ready,false)
 await assert.rejects(call('apply_district',{revision,districtId:blocked.districtId,confirm:true}),/未通过/)
 const first=await call('plan_district',req)
 const stale={revision,districtId:first.districtId,confirm:true}
 for(let i=0;i<4;i++)await call('plan_district',{...req,seed:i})
 await assert.rejects(call('apply_district',stale),/过期/)
 const last=await call('plan_district',req)
 assert.deepEqual(await call('studio_status'),before)
 const other=await call('manage_design',{action:'protect',area:req.area,revision})
 await assert.rejects(call('apply_district',{...stale,districtId:last.districtId}),/Stale/)
 await assert.rejects(call('apply_district',{...stale,districtId:last.districtId,revision:other.revision}),/过期/)
 const state=await call('studio_status')
 assert.equal(state.undo,1)
 assert.equal(state.objects,0)
 assert.deepEqual(await readdir(tmp.dir),[])
})

test('同参数共用预览，草稿只确认一次，保存重开时全部对象和书签保留',async t=>{
 const tmp=await temporary(),s=flatSite(),name='site.mcs'
 const before=serialize(s.project,initialView())
 await writeFile(join(tmp.dir,name),before)
 const session=await createSession({root:tmp.dir,project:name})
 t.after(async()=>{await session.close();await tmp.cleanup()})
 const call=makeClient(session)
 const {revision}=await call('studio_status'),params={...request(s),counts:{}}
 const plan=await planDistrict(planningContext(s),params)
 const preview=await call('plan_district',{revision,...params})
 assert.equal(preview.ready,true)
 assert.deepEqual(preview.roads.map(o=>o.points),plan.network.roads.map(o=>o.road.points))
 assert.deepEqual(preview.placed,plan.placed)
 const audit=await call('inspect_district',{districtId:preview.districtId,revision,ids:[s.oldId],includePath:true})
 assert.equal(audit.summary.pass,1)
 assert.ok(audit.buildings[0].path.length>=2)
 await assert.rejects(call('inspect_district',{districtId:preview.districtId,planId:'a',revision,ids:[s.oldId]}),/其中一个/)
 const action={districtId:preview.districtId,revision,confirm:true}
 const done=await call('apply_district',action)
 assert.equal(done.added,plan.items.length)
 assert.equal((await call('studio_status')).undo,1)
 const undo=await call('manage_design',{action:'undo',revision:done.revision})
 assert.equal(undo.objects,s.project.objects.length)
 const redo=await call('manage_design',{action:'redo',revision:undo.revision})
 const saved=await call('save_project',{revision:redo.revision,path:'accepted.mcs'})
 const disk=parseProject(gunzipSync(await readFile(join(tmp.dir,'accepted.mcs'))).toString('utf8'))
 assert.deepEqual(disk.marks,plan.marks)
 assert.deepEqual(disk.objects.slice(0,s.project.objects.length),s.project.objects)
 assert.deepEqual(disk.objects.slice(s.project.objects.length).map(o=>o.id),done.objectIds)
 const opened=await call('open_project',{mode:'open',revision:saved.revision,path:'accepted.mcs'})
 assert.equal(opened.objects,redo.objects)
 assert.equal(await readFile(join(tmp.dir,name),'utf8'),before)
})
