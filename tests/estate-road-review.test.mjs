import './isolate-profile.cjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {temporary} from '../world/test/fixtures.cjs'
import {tools} from '../mcp/tools.cjs'
import {tools as editorTools} from '../mcp/editor-tools.cjs'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'
import {fourGates} from './fixtures/neighborhood.mjs'
import {infillSite} from './fixtures/infill.mjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'

const api=bundle(`
 export {makeRoad} from './engine/index.ts'
 export {serialize,parseProject,initialView} from './src/model'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {compileBoxes} from './src/structure'
 export {districtProject} from './src/urban/stage'
 export {entryReview} from './src/district-plan'
 export {reviewEstateRoads,needsEstateRoadReview,assertEstateRoads} from './src/estate/road-review'
 export {previewNetwork,networkProject} from './src/transport/plan'
 export {createSession} from './mcp/session'
`)
const save=p=>api.serialize(p,api.initialView())
const restore=p=>api.parseProject(save(p))
const road=(id,z)=>api.makeRoad(id,[-15,15].map(x=>({x,y:64,z})),{width:3,sidewalk:1,lamps:false})
const edit=(p,id,patch)=>p.objects.map(o=>o.id===id?{...o,...patch}:o)
const street='public-south'
async function settled(site=estateSite()){
 const c=await api.planDistrict(site.ctx,site.spec)
 assert.ok(c.ready,JSON.stringify(c.issues))
 return restore(api.districtProject(site.project,c))
}

test('市政道路 · 删除、隐藏、撤掉路缘和同层新路叠盖必须复核远端 32 栋，关联道路可修复',async()=>{
 const p=await settled(estateSite(32)),before=save(p),ids=p.estates[0].groups.flat()
 assert.equal(api.needsEstateRoadReview(p,[...p.objects,road('far',200)]),false)
 assert.equal(api.needsEstateRoadReview(p,edit(p,street,{name:'路名',locked:true})),false)
 const hidden=edit(p,street,{hidden:true})
 const damaged=restore({...p,objects:hidden})
 for(const objects of [hidden,p.objects.filter(o=>o.id!==street),edit(p,street,{sidewalk:0}),
  [...p.objects,road('overlap',100)]]){
  const review=await api.entryReview(context({...p,objects}),p.objects)
  assert.equal(review.errors,32)
  assert.equal(review.total,32)
  assert.deepEqual(new Set(review.affectedIds),new Set(ids))
  assert.equal(review.estateRoads.failed,1)
  assert.equal(review.estateRoads.issues[0].code,'GATE_NO_FRONTAGE')
  assert.equal(review.estateRoads.issues[0].roadId,street)
  await assert.rejects(api.assertEstateRoads(p,objects),/qingyin-01.*south-main.*public-south/)
 }
 await api.assertEstateRoads(damaged,edit(damaged,street,{hidden:false}))
 await api.assertEstateRoads(p,edit(p,street,{sidewalkMaterial:'minecraft:bricks'}))
 await assert.rejects(api.assertEstateRoads(p,hidden,AbortSignal.abort()),{name:'AbortError'})
 assert.equal(save(p),before)
})

test('市政道路 · 同一条街关联的两院全部检查，未知证据不能批准，旁路无改动',async()=>{
 const p=await settled(infillSite()),objects=edit(p,'avenue',{sidewalk:0,sidewalkProfile:undefined})
 const result=await api.reviewEstateRoads(p,objects)
 assert.equal(result.checked,2)
 assert.equal(result.failed,2)
 assert.equal(result.errors,12)
 assert.deepEqual(new Set(result.issues.map(i=>i.estateKey)),new Set(p.estates.map(r=>r.spec.estate.key)))
 const offline={...p,world:{path:'private-path'}}
 const unknown=await api.reviewEstateRoads(offline,objects)
 assert.equal(unknown.complete,false)
 assert.equal(unknown.unknown,2)
 assert.doesNotMatch(JSON.stringify(unknown),/private-path/)
 await assert.rejects(api.assertEstateRoads(offline,objects),/UNKNOWN_CHUNK/)
})

test('市政道路 · 别的院门仍可通行也不能失去必达侧门，可选门单独报告',async()=>{
 for(const required of [true,false]){
  const site=fourGates()
  site.spec.estate.gates[1].required=required
  const p=await settled(site)
  const report=await api.reviewEstateRoads(p,edit(p,'east',{sidewalk:0}))
  assert.equal(report.checked,1)
  assert.equal(report.failed,Number(required))
  assert.equal(report.passed,Number(!required))
  const [issue]=report.issues
  assert.equal(issue.level,required?'error':'warning')
  assert.deepEqual([issue.id,issue.roadId],['east','east'])
 }
})

test('市政道路 · 可选门失去接驳后重勘保留原铺装，仅用真实有效的其他出口',async()=>{
 const site=fourGates()
 site.spec.estate.gates[1].required=false
 const p=await settled(site),[r]=p.estates,input={area:r.spec.area,revisit:r.groups[0][0]}
 for(const objects of [edit(p,'east',{sidewalk:0}),p.objects.filter(o=>o.id!=='east'),
  edit(p,'east',{hidden:true}),edit(p,'east',{points:[-31,31].map(z=>({x:61,y:64,z}))})]){
  const q=restore({...p,objects}),c=await api.planDistrict(context(q),input)
  assert.ok(c.ready,JSON.stringify(c.issues))
  assert.equal(c.batches.length,0)
  assert.deepEqual(c.estate.record.targets,r.targets)
  assert.equal(c.estate.evidence.gates[1].status,'fail')
  assert.ok(c.issues.some(i=>i.level==='warning'&&i.id==='east'))
  assert.equal(c.access.passed,6)
  assert.ok(c.access.buildings.every(b=>b.roadId!=='east'))
  const moved=await api.replanDistrict(context(q),c,{estate:{gateKey:'south',gateOffset:56}})
  assert.ok(moved.ready,JSON.stringify(moved.issues))
  const after=restore(api.districtProject(q,moved))
  assert.deepEqual(after.estates[0].targets[1],r.targets[1])
  if(!objects.some(o=>o.id==='east'))
   await assert.rejects(api.replanDistrict(context(q),c,{estate:{gateKey:'east',gateOffset:40}}),/east/)
 }
 const absent=p.objects.filter(o=>o.id!=='east')
 for(const obstacle of [
  api.makeRoad('replacement',[-10,10].map(z=>({x:50,y:64,z})),{width:3,sidewalk:1,lamps:false}),
  api.compileBoxes('booth',{x:50,y:65,z:0},'原构件',[[0,0,0,0,1,0,'minecraft:stone']],{cells:0,writes:0,volume:0})]){
  const q={...p,objects:[...absent,obstacle]},before=save(q)
  const c=await api.planDistrict(context(q),input)
  assert.equal(c.ready,false)
  assert.throws(()=>api.districtProject(q,c))
  assert.equal(save(q),before)
 }
 await assert.rejects(api.planDistrict(context({...site.project,objects:site.project.objects.filter(o=>o.id!=='east')}),site.spec),/east/)
})

test('市政道路 · 路网移除和改为 L7 都不能使既有院门断路，移除警告不降级必达门错误',async()=>{
 const p=await settled(),area={...p.estates[0].spec.area,maxZ:78}
 for(const op of [{remove:[street]},{roads:[{id:street,grade:'L7',replace:true,reset:true}]}]){
  const c=await api.previewNetwork(context(p),{area,...op})
  assert.equal(c.ready,false)
  assert.ok(c.issues.some(i=>i.code==='GATE_NO_FRONTAGE'&&i.level==='error'&&i.roadId===street))
  assert.deepEqual(new Set(c.changes[0].entrances),new Set(p.estates[0].groups.flat()))
  assert.throws(()=>api.networkProject(p,c))
 }
})

async function client(t,p,catalogs={}){
 const {dir,cleanup}=await temporary()
 t.after(cleanup)
 await writeFile(join(dir,'homes.mcs'),save(p))
 for(const [file,{blocks}] of Object.entries(catalogs))
  await writeFile(join(dir,file),JSON.stringify({format:'mc-map-catalog-1',dataVersion:3465,blocks}))
 const session=await api.createSession({root:dir,project:'homes.mcs'})
 const cli=await districtClient(tools,session.call)
 t.after(async()=>{cli.close();await session.close()})
 return cli
}

const portal='fixture:portal'
function catalog(solid){
 const state={support:solid,walkThrough:!solid,replaceable:false,gravity:false,fluid:false,
  attached:false,blockEntity:false,paintable:true}
 return {blocks:[{id:portal,defaultState:portal,blockEntity:false,properties:{},physics:{[portal]:state}}],names:{}}
}
async function portalSite(solid){
 const p=await settled()
 const item=api.compileBoxes('panel',{x:0,y:65,z:35},'门帘',[[0,0,0,0,0,0,portal]],{cells:0,writes:0,volume:0})
 return restore({...p,catalog:catalog(solid),objects:[...p.objects,item]})
}

test('R2 · 改目录物性须复核，重命名无影响，未知碰撞和封门均不能确认',async()=>{
 const p=await portalSite(false)
 const rename={...p,catalog:catalog(false)}
 rename.catalog.blocks[0].name='新名称'
 assert.equal(api.needsEstateRoadReview(p,p.objects,rename),false)
 for(const [replacement,code] of [[catalog(true),'ENTRY_BLOCKED'],[undefined,'UNKNOWN_COLLISION']]){
  const q={...p,catalog:replacement}
  assert.ok(api.needsEstateRoadReview(p,p.objects,q))
  const check=await api.reviewEstateRoads(p,p.objects,undefined,q)
  assert.equal(check.errors,6)
  assert.equal(check.mayConfirmClosure,undefined)
  assert.equal(check.issues[0].cause,code)
  assert.deepEqual(check.issues[0].point,{x:0,y:65,z:35})
  assert.equal((await api.reviewEstateRoads(q,q.objects,undefined,p)).passed,1)
 }
})

test('R2 · 独立 MCP 拒绝会堵门的目录并保留历史，可通过导入正确物性修复旧档',async t=>{
 const files={'blocked.json':catalog(true),'open.json':catalog(false)}
 const cli=await client(t,await portalSite(false),files)
 const first=await cli.call('studio_status')
 await assert.rejects(cli.call('import_asset',{revision:first.revision,kind:'catalog',path:'blocked.json'}),
  /south-main.*0, 65, 35.*ENTRY_BLOCKED/)
 assert.deepEqual(await cli.call('studio_status'),first)
 const p=await portalSite(true),old=await client(t,p,files)
 const inspect=async revision=>(await old.call('inspect_district',{revision,mode:'estateExit',estateKey:p.estates[0].spec.estate.key})).access.passed
 const {revision}=await old.call('studio_status')
 assert.equal(await inspect(revision),0)
 const fixed=await old.call('import_asset',{revision,kind:'catalog',path:'open.json'})
 assert.equal(await inspect(fixed.revision),6)
 const undo=await old.call('manage_design',{revision:fixed.revision,action:'undo'})
 assert.match(undo.historyWarning,/south-main.*ENTRY_BLOCKED/)
 assert.equal(await inspect(undo.revision),0)
 const redo=await old.call('manage_design',{revision:undo.revision,action:'redo'})
 assert.equal(await inspect(redo.revision),6)
})

test('市政道路 · 两端提案都拒绝断路，直接应用、移除及批量编辑不能跳过，合法铺砖仍可撤销',async t=>{
 const project=await settled(),area={...project.estates[0].spec.area,maxZ:78}
 const cli=await client(t,project),editor=await districtEditor({project,area},api.initialView())
 const desk=await districtClient(editorTools,editor.dispatch)
 t.after(()=>{desk.close();editor.close()})
 const disallow={type:'edit',id:street,set:{sidewalk:0}}
 const paving={type:'edit',id:street,set:{sidewalkMaterial:'bricks'}}
 for(const host of [cli,desk]){
  const first=await host.call('studio_status'),{revision}=first
  const args={revision,operations:[disallow]}
  const reject=await host.call('validate_design',args)
  assert.equal(reject.valid,false)
  assert.equal(reject.planId,undefined)
  assert.equal(reject.districtAudit.errors,6)
  assert.match(reject.issues.join(),/qingyin-01.*south-main.*public-south/)
  if(host===desk){
   await assert.rejects(host.call('submit_design',{...args,title:'更换路面'}),/south-main/)
   assert.equal(editor.submitted.length,0)
  }else{
   const direct=await cli.call('apply_design',args)
   assert.equal(direct.applied,false)
   await assert.rejects(cli.call('manage_design',{revision,action:'remove',ids:[street]}),/south-main/)
  }
  assert.deepEqual(await host.call('studio_status'),first)
  const valid=await host.call('validate_design',{revision,operations:[paving]})
  assert.ok(valid.valid,JSON.stringify(valid.issues))
  assert.equal(valid.districtAudit.estateRoads.passed,1)
  if(host===cli){
   const changed=await cli.call('apply_design',{revision,planId:valid.planId})
   assert.equal(changed.applied,true)
   await cli.call('manage_design',{revision:changed.revision,action:'undo'})
   assert.deepEqual((await cli.call('studio_status')).estates,first.estates)
  }
 }
})

test('市政道路 · 批量修复只判断合并后的结果，旧工程仍可读取，失败不留下半批修改',async t=>{
 const p=await settled()
 p.objects.push(road('left',40),road('right',41))
 const cli=await client(t,p),first=await cli.call('studio_status'),{revision}=first
 const remove=ids=>cli.call('manage_design',{revision,action:'remove',ids})
 await assert.rejects(remove(['left',street]),/south-main/)
 assert.deepEqual(await cli.call('studio_status'),first)
 const fixed=await remove(['left','right'])
 const result=await cli.call('inspect_district',{revision:fixed.revision,mode:'estateExit',estateKey:p.estates[0].spec.estate.key})
 assert.equal(result.access.passed,6)
})
