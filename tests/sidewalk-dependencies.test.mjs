import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {temporary} from '../world/test/fixtures.cjs'
import {tools} from '../mcp/tools.cjs'
import {tools as desktopTools} from '../mcp/editor-tools.cjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'
import {context} from './fixtures/estate.mjs'
import {bundle} from './bundle.mjs'

const {fresh,parseProject,serialize,initialView,makeRoad,compileBoxes,planDistrict,districtProject,
 replanDistrict,inspectDistrict,savedStreets,reviewStreets,needsStreetReview,changeStreetBinding}=bundle(`
 export {fresh,parseProject,serialize,initialView} from './src/model'
 export {makeRoad} from './engine/index.ts'
 export {compileBoxes} from './src/structure'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {inspectDistrict} from './src/district-inspect'
 export {savedStreets} from './src/streets/spec'
 export {reviewStreets,needsStreetReview,changeStreetBinding} from './src/streets/dependencies'
`)
const area={minX:-100,maxX:100,minZ:-60,maxZ:60,minY:-64,maxY:319}
const road=(id='rd',z=0)=>makeRoad(id,[-80,80].map(x=>({x,z,y:64})),{sidewalk:5,sidewalkProfile:'shaded',width:7,lamps:false})
const original=()=>({...fresh(),objects:[road()]})
const run=(p,street,region=area)=>planDistrict(context(p),{area:region,street:{roadId:'rd',...street}})
const encode=p=>serialize(p,initialView())
const confirm=(p,c)=>{
 assert.ok(c.ready,JSON.stringify(c.issues))
 return parseProject(encode(districtProject(p,c)))
}
const start={clearWidth:5,density:85,minimumTrees:3}
const paint={pavingOnly:true,paving:'bricks'}
const inspect=(p,clearWidth,roadId='rd')=>inspectDistrict(context(p),{mode:'sidewalkWidth',roadId,clearWidth},new AbortController().signal)
const pole=(x=0,z=-5,id='stone',state='stone')=>compileBoxes(id,{x,y:65,z},id,
 [[0,0,0,0,1,0,'minecraft:'+state]],{cells:0,writes:0,volume:0})
const add=(p,...items)=>({...p,objects:[...p.objects,...items]})
const saved=async(p=original())=>confirm(p,await run(p,start))

test('C01 · 仅换铺装不改任何约束，试算、显式查询和重开使用同一份记录',async()=>{
 const p=await saved(),q=add(p,pole()),snapshot=encode(q)
 const check=await inspect(q)
 assert.equal(check.requiredBy,'saved')
 assert.deepEqual([check.extent,check.presetMinimum,check.required,check.savedWidth,check.passed,check.minimumSide],
  ['road',2,5,5,false,'left'])
 assert.deepEqual(check.sides.map(s=>s.minimum),[3,5])
 assert.deepEqual(check.sides[0].point,{x:0,y:65,z:-5})
 const trial=await inspect(q,2)
 assert.deepEqual([trial.requiredBy,trial.required,trial.passed,trial.meetsSavedWidth],['input',2,true,false])
 for(const changes of [{},{clearWidth:2},{minimumTrees:0},{palette:'banyan'},{density:95}]){
  const c=await run(q,{...paint,...changes})
  assert.ok(!c.ready&&c.issues.some(i=>i.code==='SIDEWALK_WIDTH'))
  assert.equal(c.street.width.required,c.street.record.spec.clearWidth)
  assert.equal(c.spec.street.clearWidth,5)
  if(Object.keys(changes).length){
   const only=await run(p,{...paint,...changes})
   assert.ok(!only.ready&&only.issues.some(i=>i.code==='PAVING_ONLY_OPTIONS'))
  }
  assert.throws(()=>districtProject(q,c))
 }
 const fixed=confirm(p,await run(p,paint))
 assert.equal(fixed.objects[0].sidewalkMaterial,'minecraft:bricks')
 assert.deepEqual(fixed.objects.slice(1),p.objects.slice(1))
 assert.deepEqual(fixed.streets,p.streets)
 assert.equal((await inspect(fixed)).required,5)
 const full=await run(q,{clearWidth:2})
 assert.ok(full.issues.some(i=>i.code==='STREET_CONSTRAINTS'&&i.message.includes('5 → 2')))
 const lowered=confirm(q,full)
 assert.equal((await inspect(lowered)).required,2)
 const again=confirm(lowered,await run(lowered,paint))
 assert.equal((await inspect(again)).passed,true)
 assert.equal(encode(q),snapshot)
 const clean=original()
 assert.equal(confirm(clean,await run(clean,paint)).streets,undefined)
 const first=await run(clean,start)
 const revision=await replanDistrict(context(clean),first,{street:{...paint,clearWidth:2}})
 assert.equal(revision.ready,false)
 assert.equal(revision.street.width.required,5)
})

test('C01 · 普通变更只审查受影响街道及最终图层，损坏的旧档可改绑或保留独立物件',async()=>{
 const p=await saved(),[r,...rest]=p.objects
 const clean=encode(p)
 const lost={...p,objects:rest}
 const narrow={...p,objects:[{...r,sidewalk:2,sidewalkProfile:'plain'},...rest]}
 assert.equal((await inspect(narrow)).required,5)
 assert.equal((await inspect(narrow)).passed,false)
 assert.match(savedStreets(narrow)[0].repair,/净宽 5 格/)
 await assert.rejects(run(narrow,paint),/净宽 5 格/)
 const removed=changeStreetBinding(p,'rd')
 assert.equal(removed.streets,undefined)
 assert.deepEqual(removed.objects,p.objects)
 assert.ok(!needsStreetReview(removed,{...removed,objects:rest}))
 for(const next of [lost,narrow,{...p,objects:[{...r,hidden:true},...rest]},
   {...p,objects:[road('rd',1000),...rest]},add(p,pole()),{...p,zones:[
    {id:'keep',name:'保留',minX:10,maxX:10,minZ:-5,maxZ:-5,minY:65,maxY:66}]}]){
  assert.ok(needsStreetReview(p,next))
  assert.equal(reviewStreets(p,next).issues[0].roadId,'rd')
 }
 assert.equal(needsStreetReview(p,add(p,pole(0,2000))),false)
 assert.deepEqual(reviewStreets(p,add(p,pole(),pole(0,-5,'erase','air'))).issues,[])
 const restored=parseProject(encode(lost))
 assert.match(savedStreets(restored)[0].repair,/rd.*缺失/)
 for(const target of [road('rd-2',3000),{...road('rd-2'),hidden:true},{...road('rd-2'),sidewalkProfile:'plain',sidewalk:2}])
  assert.throws(()=>changeStreetBinding(add(restored,target),'rd','rd-2'))
 const orphan={...restored,objects:[road('rd-2'),...restored.objects]}
 orphan.objects[1].locked=true
 const next=parseProject(encode(changeStreetBinding(orphan,'rd','rd-2')))
 assert.deepEqual(next.objects,orphan.objects)
 assert.deepEqual(next.streets[0].links,p.streets[0].links)
 assert.equal((await inspect(next,undefined,'rd-2')).passed,true)
 assert.equal((await run(next,{roadId:'rd-2',...paint})).ready,true)
 assert.equal(encode(p),clean)
 assert.throws(()=>reviewStreets(p,lost,AbortSignal.abort()),{name:'AbortError'})
})

test('C01 · 十字路口旁的已确认街段按该段复核，交叉口另一端的修改不算本段阻塞',async()=>{
 const p=original()
 p.objects.push({...road('cross'),points:[-60,60].map(z=>({x:0,y:64,z}))})
 const segment={...area,minX:14,maxX:65}
 const q=confirm(p,await run(p,{clearWidth:5},segment))
 const report=await inspect(q)
 assert.equal(report.extent,'frontage')
 assert.ok(report.frontage.min>0)
 assert.ok(report.passed)
 assert.deepEqual(reviewStreets(q,add(q,pole(-30))).issues,[])
 assert.equal(reviewStreets(q,add(q,pole(74))).issues[0].code,'SIDEWALK_WIDTH')
})

test('C01 · 两端 MCP 净宽目标、遮挡与改路审批一致，解除、改绑和撤销重做可恢复原引用',async t=>{
 const temp=await temporary(),p=await saved(),file=join(temp.dir,'street.mcs'),data=encode(p)
 let session,cli,editor,desktop
 t.after(async()=>{
  cli?.close();desktop?.close();editor?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 const lost={...p,objects:[road('replacement'),...p.objects.slice(1)]}
 await writeFile(file,data)
 await writeFile(join(temp.dir,'lost.mcs'),encode(lost))
 session=await bundle("export {createSession} from './mcp/session'").createSession({root:temp.dir,project:'street.mcs'})
 cli=await districtClient(tools,session.call)
 editor=await districtEditor({project:p,area},initialView())
 desktop=await districtClient(desktopTools,editor.dispatch)
 const change={type:'edit',id:'rd',set:{sidewalkProfile:'plain'}}
 const obstruction={type:'structure.add',x:0,y:65,z:-5,boxes:[[0,0,0,0,1,0,'stone']]}
 const query={mode:'sidewalkWidth',roadId:'rd'}
 for(const {call} of [cli,desktop]){
  const {revision}=await call('studio_status')
  const check=await call('inspect_district',{revision,...query})
  assert.deepEqual([check.required,check.requiredBy,check.minimum],[5,'saved',5])
  for(const op of [change,obstruction]){
   const request={revision,operations:[op]},candidate=await call('validate_design',request)
   assert.equal(candidate.valid,false)
   assert.equal(candidate.planId,undefined)
   const issue=candidate.districtAudit.greenery.streets.issues[0]
   assert.equal(issue.code,op===change?'STREET_BINDING':'SIDEWALK_WIDTH')
   if(call===cli.call)assert.equal((await call('apply_design',request)).applied,false)
   else await assert.rejects(call('submit_design',{...request,title:'变更道路'}),/净宽/)
  }
  assert.equal((await call('studio_status')).revision,revision)
 }
 const at=(await desktop.call('studio_status')).revision
 const spec={area,street:{roadId:'rd',...paint}}
 const ticket=await desktop.call('submit_district',{title:'仅换铺装',revision:at,spec})
 const panel=await editor.review(ticket.proposalId)
 const candidate=await planDistrict(editor.vp,panel.spec)
 assert.ok(candidate.ready)
 assert.equal(candidate.street.width.required,5)
 assert.equal(editor.submitted.length,0)
 panel.confirm(districtProject(editor.state.p,candidate),candidate.items[0].id,area)
 assert.deepEqual(editor.state.p.streets,p.streets)
 let {revision}=await cli.call('studio_status')
 const send=async(name,args={})=>{
  const r=await cli.call(name,{revision,...args})
  revision=r.revision
  return r
 }
 const manage=(action,args={})=>send('manage_design',{action,...args})
 const record=async()=> (await cli.call('studio_status')).streets?.[0]
 await assert.rejects(manage('remove',{ids:['rd']}),/道路 rd/)
 await assert.rejects(manage('undo'),/Nothing to undo/)
 const preview=await send('plan_district',{area,street:{roadId:'rd',clearWidth:3}})
 assert.equal((await send('inspect_district',{...query,districtId:preview.districtId})).required,3)
 assert.equal((await send('inspect_district',query)).required,5)
 await manage('detach_street',{id:'rd'})
 assert.equal(await record(),undefined)
 await manage('remove',{ids:['rd']})
 await manage('undo')
 await manage('undo')
 assert.equal((await record()).street.roadId,'rd')
 await manage('redo')
 assert.equal(await record(),undefined)
 await send('open_project',{mode:'open',path:'lost.mcs',discard:true})
 assert.match((await record()).repair,/rd/)
 await manage('rebind_street',{id:'rd',targetRoadId:'replacement'})
 assert.equal((await record()).street.roadId,'replacement')
 await manage('undo')
 assert.match((await record()).repair,/rd/)
 await manage('redo')
 assert.equal((await record()).street.roadId,'replacement')
 await send('save_project',{path:'fixed.mcs'})
 await send('open_project',{mode:'open',path:'fixed.mcs'})
 assert.equal((await send('inspect_district',{...query,roadId:'replacement'})).required,5)
 assert.equal(await readFile(file,'utf8'),data)
})
