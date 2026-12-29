import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'
import {tools} from '../mcp/tools.cjs'
import {tools as editorTools} from '../mcp/editor-tools.cjs'
import {temporary} from '../world/test/fixtures.cjs'
const {createSession,treeSpecies,planDistrict,replanDistrict,districtProject,serialize,parseProject,initialView,generate}=bundle(`
 export {createSession} from './mcp/session'
 export {treeSpecies} from './src/streets/tree'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {serialize,parseProject,initialView} from './src/model'
 export {generate} from './engine/index.ts'
`)
const save=p=>serialize(p,initialView())
const plan=(p,s)=>planDistrict(context(p),s)
const byId=(p,id)=>p.objects.find(o=>o.id===id)
const commit=(p,c)=>parseProject(save(districtProject(p,c)))
async function streetSite(){
 const {ctx,project,spec}=estateSite()
 const built=commit(project,await planDistrict(ctx,spec))
 const area={...spec.area,minX:-80,maxX:80,minZ:-55,maxZ:85}
 const street={roadId:'public-south',density:85,yard:true,palette:'camphor'}
 const p=commit(built,await plan(built,{area,street}))
 const link=p.streets[0].links.find(l=>l.key.startsWith('tree-')&&l.key.includes('-yard-')&&
  byId(p,l.id).template.palette.some(s=>s.includes('birch_leaves')))
 return {p,area,street,id:link.id}
}

const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
// The standalone writer places view after the saved plans. Compare the
// complete JSON including ordered layers, template tables and tree links.
const sameProject=(a,b)=>assert.deepEqual(JSON.parse(save(a)),JSON.parse(save(b)))
const request=({id,area,street},palette)=>({area,street,tree:{id,palette}})
const materials={camphor:['oak','birch'],banyan:['dark_oak','jungle'],flame:['jungle','azalea']}

function verifyPlan(c,id,palette){
 ready(c)
 assert.deepEqual(c.spec.tree,{id,palette})
 assert.deepEqual(c.diff.changed,[id])
 assert.deepEqual(c.diff.added,[])
 assert.deepEqual(c.diff.removed,[])
 assert.deepEqual(c.batches.flatMap(b=>b.ids),[id])
 assert.equal(c.access.passed,6)
 assert.ok(c.street.width.complete&&c.street.width.passed)
}

function verifyScene(site,p,palette){
 const {p:before,id}=site
 assert.deepEqual(p.objects.map(o=>o.id),before.objects.map(o=>o.id))
 for(const o of before.objects)if(o.id!==id)assert.deepEqual(byId(p,o.id),o)
 assert.deepEqual(p.estates,before.estates)
 assert.deepEqual(p.streets,before.streets)
 assert.deepEqual(p.zones,before.zones)
 const [wood,accent]=materials[palette]
 const cells=o=>{
  const blocks=[]
  generate([o],(x,y,z,state)=>blocks.push([x,y,z,state]))
  return blocks
 }
 const tree=byId(p,id)
 assert.equal(treeSpecies(tree),palette)
 assert.deepEqual(cells(tree),cells(byId(before,id)).map(([x,y,z,state])=>[x,y,z,state
  .replace('minecraft:oak_wood','minecraft:'+wood+'_wood')
  .replace('minecraft:oak_leaves','minecraft:'+wood+'_leaves')
  .replace('minecraft:birch_leaves','minecraft:'+accent+'_leaves')]))
}

test('C02 · 香樟、榕树、凤凰木单棵轮换后逐格复原，重种保留局部手改，不能夹带整街修改',async()=>{
 const site=await streetSite(),{p,id,area,street}=site
 const original=save(p)
 let current=p
 for(const palette of ['banyan','flame','camphor']){
  const before=save(current),c=await plan(current,request(site,palette))
  verifyPlan(c,id,palette)
  assert.equal(save(current),before)
  const forged=structuredClone(c)
  forged.spec.tree.id='other'
  assert.throws(()=>districtProject(current,forged))
  await assert.rejects(replanDistrict(context(current),c,{street:{density:0}}),/单棵换种/)
  const next=districtProject(current,c)
  for(const o of current.objects)if(o.id!==id)assert.equal(byId(next,o.id),o)
  current=parseProject(save(next))
  verifyScene(site,current,palette)
  if(palette!=='camphor'){
   const replant=await plan(current,{area,street})
   ready(replant)
   assert.ok(replant.street.retained.includes(id))
   assert.deepEqual(byId(commit(current,replant),id),byId(current,id))
  }
 }
 assert.equal(save(current),original)
 const spec=request(site,'flame')
 for(const patch of [
  {street:{...street,density:0}},{street:{...street,paving:'bricks'}},{street:undefined},
  {area:{...area,minX:area.minX+1}},{tree:{id,palette:'oak'}},{tree:{id,palette:'camphor'}},
  {tree:{id:street.roadId,palette:'flame'}},{tree:{id,palette:'flame',x:0}}
 ])await assert.rejects(plan(p,{...spec,...patch}))
 assert.equal(save(p),original)
})

async function channels(t,{p,area}){
 const temp=await temporary(),file=join(temp.dir,'before.mcs')
 let cli,host,editor,session
 t.after(async()=>{
  cli?.close();host?.close();editor?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 const data=save(p)
 await writeFile(file,data,{flag:'wx'})
 session=await createSession({root:temp.dir,project:'before.mcs'})
 cli=await districtClient(tools,session.call)
 editor=await districtEditor({project:p,area},initialView())
 host=await districtClient(editorTools,editor.dispatch)
 const status=()=>cli.call('studio_status'),start=await status()
 let revision=start.revision
 async function send(name,args={}){
  const r=await cli.call(name,{revision,...args})
  revision=r.revision
  return r
 }
 async function snapshot(path){
  await send('save_project',{path})
  return parseProject(gunzipSync(await readFile(join(temp.dir,path))).toString('utf8'))
 }
 async function panel(spec){
  const ticket=await host.call('submit_district',{revision:(await host.call('studio_status')).revision,title:'单棵换种',spec})
  assert.equal(ticket.status,'pending')
  const view=await editor.review(ticket.proposalId)
  assert.deepEqual(view.spec.tree,spec.tree)
  return view
 }
 async function unchanged(){
  assert.equal(editor.submitted.length,0)
  assert.equal(save(editor.state.p),data)
  assert.deepEqual(await status(),start)
  assert.deepEqual(await readdir(temp.dir),['before.mcs'])
  assert.equal(await readFile(file,'utf8'),data)
 }
 return {send,panel,editor,snapshot,unchanged,file}
}

test('C02/T05 · 桌面审批与独立 MCP 只换同一棵树，审批前不写，确认后可一次撤销重做、另存并换回原树种',async t=>{
 const site=await streetSite(),{p,id,area}=site
 const other=p.streets[0].links.find(l=>l.id!==id&&l.key.startsWith('tree-'))
 byId(p,other.id).locked=true
 const {send,panel,editor,snapshot,unchanged,file}=await channels(t,site)
 const spec=request(site,'flame'),direct=await plan(p,spec)
 const view=await panel(spec),desktop=await planDistrict(editor.vp,view.spec)
 const cli=await send('plan_district',spec)
 for(const c of [direct,desktop,cli]){
  verifyPlan(c,id,'flame')
  assert.deepEqual(c.diff,direct.diff)
  assert.deepEqual(c.batches,direct.batches)
  assert.equal(c.street.trees,direct.street.trees)
 }
 assert.deepEqual(cli.street.objects,p.streets[0].links.map(({key,id})=>({key,id})))
 assert.ok(!JSON.stringify(cli.street).includes('digest'))
 const {districtId}=cli
 await assert.rejects(send('apply_district',{districtId}))
 await assert.rejects(send('replan_district',{districtId,edit:{street:{density:0}}}),/单棵换种/)
 await assert.rejects(send('manage_design',{action:'undo'}),/Nothing to undo/)
 await unchanged()
 const applied=await send('apply_district',{districtId,confirm:true})
 assert.equal(applied.added,0)
 assert.equal(applied.removed,0)
 assert.equal(applied.batches,1)
 await assert.rejects(send('apply_district',{districtId,confirm:true}),/过期/)
 view.confirm(districtProject(editor.state.p,desktop),id,area)
 assert.equal(editor.submitted.length,1)
 const expected=commit(p,direct)
 verifyScene(site,editor.state.p,'flame')
 assert.equal(save(editor.state.p),save(expected))
 assert.equal(await readFile(file,'utf8'),save(p))
 await send('manage_design',{action:'undo'})
 sameProject(await snapshot('undone.mcs'),p)
 await send('manage_design',{action:'redo'})
 const redone=await snapshot('changed.mcs')
 verifyScene(site,redone,'flame')
 sameProject(redone,expected)
 await send('open_project',{mode:'open',path:'changed.mcs'})
 const back=await send('plan_district',request(site,'camphor'))
 verifyPlan(back,id,'camphor')
 await send('apply_district',{districtId:back.districtId,confirm:true})
 sameProject(await snapshot('restored.mcs'),p)
 assert.equal(await readFile(file,'utf8'),save(p))
})

test('C02/T01 · 被锁定的目标树在直调和两端 MCP 均不可替换，工程及历史不变',async t=>{
 const site=await streetSite(),{p,id}=site
 byId(p,id).locked=true
 const {send,panel,editor,unchanged}=await channels(t,site)
 const spec=request(site,'banyan')
 await assert.rejects(plan(p,spec),/锁定/)
 await assert.rejects(send('plan_district',spec),/锁定/)
 const view=await panel(spec)
 await assert.rejects(planDistrict(editor.vp,view.spec),/锁定/)
 await assert.rejects(send('manage_design',{action:'undo'}),/Nothing to undo/)
 await assert.rejects(send('manage_design',{action:'redo'}),/Nothing to redo/)
 await unchanged()
})
