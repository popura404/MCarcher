import test from 'node:test'
import assert from 'node:assert/strict'
import {temporary} from '../world/test/fixtures.cjs'
import {bundle} from './bundle.mjs'
import {context} from './fixtures/estate.mjs'

const api=bundle(`
 export {fresh} from './src/model'
 export {proposal} from './src/planner'
 export {trial} from './src/agent-plan'
 export {checkChangedSupport,needsSupportReview} from './src/entrance-site'
 export {auditDistrict} from './src/district-audit'
 export {entryReview,assertLinkedSupport,affectedBuildings} from './src/district-plan'
 export {districtCandidate} from './src/district-candidate'
 export {checkRoutes} from './src/transport/graph'
 export {createGrid} from './src/terrain/grid'
 export {compile} from './src/compile-worker'
 export {createSession} from './mcp/session'
`)
const street={type:'road.add',points:[[-30,64,19],[30,64,19]],width:7,sidewalk:3,lamps:false}
const home={type:'building.add',x:-8,z:-10,width:17,depth:17,style:'residential',entranceDesign:{plinthHeight:2}}
const block=(x,y,z,state)=>({type:'structure.add',x,y,z,boxes:[[0,0,0,0,0,0,state]]})
const hole=block(0,62,6,'air'),fill=block(0,62,6,'stone')
const project=(...operations)=>({...api.fresh(),objects:api.proposal(JSON.stringify({operations}),api.fresh()).objects})
const review=(p,...operations)=>api.trial(JSON.stringify({operations}),p,undefined,{})
const patch=p=>api.compile({op:'patch',items:p.objects,old:[],zones:p.zones,flat:p.ground})
const inspect=p=>api.auditDistrict(context(p),{ids:[p.objects.find(o=>o.kind==='building').id]})

test('R1 · 已有二层空洞阻止试算和直接提交，回填后按票据提交、巡检并导出世界',async t=>{
 const tmp=await temporary()
 let session
 t.after(async()=>{try{await session?.close()}finally{await tmp.cleanup()}})
 session=await api.createSession({root:tmp.dir,enabled:[]})
 const signal=new AbortController().signal
 let {revision}=await session.call('studio_status',{},signal)
 async function call(name,args){
  const result=await session.call(name,{revision,...args},signal)
  revision=result.revision
  return result
 }
 assert.equal((await call('apply_design',{operations:[street,hole]})).applied,true)
 for(const name of ['validate_design','apply_design']){
  const bad=await call(name,{operations:[home]})
  assert.equal(bad.valid,false)
  assert.equal(bad.applied,false)
  assert.equal(bad.planId,undefined)
  assert.match(bad.issues.join(),/支撑.*0,62,6/)
 }
 const plan=await call('validate_design',{operations:[home,fill]})
 assert.ok(plan.valid,JSON.stringify(plan.issues))
 const applied=await call('apply_design',{planId:plan.planId})
 assert.ok(applied.applied)
 const result=await call('inspect_district',{ids:[applied.ids[0]]})
 assert.equal(result.summary.pass,1)
 const bad=await call('apply_design',{operations:[hole]})
 assert.equal(bad.applied,false)
 await call('save_project',{path:'repaired.mcs'})
 assert.ok((await call('export_design',{format:'world',path:'repaired',spawn:{x:0,z:14}})).valid)
})

test('R1 · 楼体、门槛、平台边缘、梯段每列检查两层，试算、入口、全巡检和导出定位一致',async()=>{
 const flat=project(street,home)
 assert.equal((await inspect(flat)).summary.pass,1)
 for(const [x,y,z,state] of [[0,63,0,'air'],[0,62,6,'air'],[2,62,7,'water'],[-1,63,9,'air'],[0,62,10,'water']]){
  const cut=block(x,y,z,state),location=[x,y,z].join()
  for(const [p,operations] of [[api.fresh(),[home,cut]],[api.fresh(),[cut,home]],[project(cut),[home]],[flat,[cut]]]){
   const trial=review(p,...operations)
   assert.equal(trial.valid,false,location)
   assert.ok(trial.issues.some(s=>s.includes(location)))
  }
  const damaged=project(street,home,cut),[,,last]=damaged.objects
  const entry=await api.entryReview(context(damaged),damaged.objects.slice(0,-1))
  assert.ok(entry.supportIssue.includes(location))
  const report=await inspect(damaged),[issue]=report.issues
  assert.equal(report.summary.fail,1)
  assert.deepEqual([issue.code,issue.at,issue.blockerId],['ENTRY_UNSUPPORTED',{x,y,z},last.id])
  await assert.rejects(patch(damaged),new RegExp(location))
  const repair=block(x,y,z,'stone')
  for(const operations of [[home,cut,repair],[cut,home,repair],[cut,repair,home]])
   assert.ok(review(api.fresh(),...operations).valid)
  const fixed=project(street,cut,home,repair)
  assert.equal((await inspect(fixed)).summary.pass,1)
  assert.deepEqual((await patch(fixed)).problems,[])
 }
})

test('R1 · 叠层以最终覆盖为准，移除、隐藏、移动回填或改动远墙下方仍会触发核验',async()=>{
 const p=project(street,home,hole,fill),[road,b,cut,repair]=p.objects
 for(const objects of [[road,b,cut],[road,b,cut,{...repair,hidden:true}],[road,b,cut,{...repair,x:1}],
  [road,b,repair,cut],[road,b,{...cut,manual:true},repair]]){
  assert.throws(()=>api.checkChangedSupport(p,objects),/0,62,6/)
  assert.match((await api.entryReview(context({...p,objects}),p.objects)).supportIssue,/0,62,6/)
 }
 const zone={id:'keep',name:'保留',minX:0,maxX:0,minY:62,maxY:62,minZ:6,maxZ:6}
 const safe={...p,zones:[zone],objects:[road,b,cut]}
 assert.equal((await inspect(safe)).summary.pass,1)
 assert.doesNotThrow(()=>api.checkChangedSupport({...safe,objects:[]},safe.objects))
 assert.throws(()=>api.checkChangedSupport(safe,safe.objects,{...safe,zones:[]}),/0,62,6/)
 assert.throws(()=>api.checkChangedSupport(p,p.objects,{...p,ground:60}),/支撑/)
 const far=project({...home,z:-42,depth:49},block(7,62,-42,'air'))
 assert.deepEqual(api.affectedBuildings(far.objects.slice(0,1),far.objects),[far.objects[0].id])
 assert.match((await api.entryReview(context(far),far.objects.slice(0,1))).supportIssue,/7,62,-42/)
})

test('R1 · 关联存档仅按需读取，缺区块、未知碰撞、过期、取消和采样超限均不误报通过',async()=>{
 const p=project(home),ctx=context(p)
 ctx.world={minY:-64,maxY:319,serial:0}
 let reads=0
 ctx.readChunks=async coords=>{reads++;return coords.map(()=>null)}
 const [b]=p.objects
 const prior=[b]
 assert.equal(api.needsSupportReview(p,prior),false)
 assert.equal(api.needsSupportReview(p,[{...b,locked:true}]),false)
 await api.assertLinkedSupport(ctx,prior)
 assert.equal(reads,0)
 await assert.rejects(api.assertLinkedSupport(ctx,[]),/UNKNOWN_CHUNK/)
 const review=await api.entryReview(ctx,[])
 assert.equal(review.state,'partial')
 assert.match(review.supportIssue,/UNKNOWN_CHUNK/)
 const controller=new AbortController()
 ctx.readChunks=async()=>{controller.abort();return []}
 await assert.rejects(api.assertLinkedSupport(ctx,[],controller.signal),{name:'AbortError'})
 ctx.readChunks=async()=>{ctx.world.serial++;return []}
 await assert.rejects(api.assertLinkedSupport(ctx,[]),/变化/)
 const unknown=project(street,home,hole)
 unknown.objects[2].template.palette[0]='test:missing'
 const report=await inspect(unknown)
 assert.equal(report.complete,false)
 assert.equal(report.summary.unknown,1)
 assert.equal(report.issues[0].code,'UNKNOWN_COLLISION')
 const huge={...p,objects:[{...b,width:512,depth:512}]}
 const limited=await api.entryReview(context(huge),[])
 assert.equal(limited.state,'partial')
 assert.match(limited.supportIssue,/SEARCH_LIMIT/)
 assert.throws(()=>api.checkChangedSupport(api.fresh(),huge.objects),/SEARCH_LIMIT/)
})

test('R1 · 复核关联区块两层，保护区拦截回填时重新检查原地基，路网也拒绝带空洞的住宅',async()=>{
 const p=project(home,fill),ctx=context(p)
 ctx.world={minY:-64,maxY:319,serial:7}
 ctx.readChunks=async coords=>coords.map(([cx,cz])=>{
  const soil=new Uint16Array(4096).fill(1)
  if(cx===0&&cz===0)soil[14*256+6*16]=0
  return {cx,cz,partial:false,palette:['minecraft:air','minecraft:stone'],
   sections:[{y:3,blocks:soil},{y:4,blocks:new Uint16Array(4096).fill(1,0,256)}],blockEntities:[]}
 })
 await api.assertLinkedSupport(ctx,[])
 const area={minX:0,maxX:0,minY:62,maxY:62,minZ:6,maxZ:6}
 const next={...p,zones:[{...area,id:'keep',name:'保留'}]}
 const protectedScene=api.districtCandidate(ctx,next.objects,next)
 await assert.rejects(api.assertLinkedSupport(protectedScene,p.objects,undefined,p),/支撑.*0,62,6/)
 const damaged=project(street,home,hole)
 const grid=api.createGrid(damaged,{minX:-32,minY:0,minZ:-32,maxX:32,maxY:128,maxZ:32})
 const [route]=api.checkRoutes(damaged,grid,[{id:'walk',mode:'walk',building:damaged.objects[1].id,
  from:{x:0,y:66,z:6},to:{x:0,y:64,z:13}}])
 assert.equal(route.reachable,false)
 assert.equal(route.issues[0].code,'ENTRY_UNSUPPORTED')
 assert.deepEqual(route.issues[0].point,{x:0,y:62,z:6})
})
