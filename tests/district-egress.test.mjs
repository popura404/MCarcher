import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {temporary} from '../world/test/fixtures.cjs'
import {tools} from '../mcp/tools.cjs'
import {tools as desktopTools} from '../mcp/editor-tools.cjs'
import {districtClient,districtEditor} from './fixtures/city-mcp.mjs'
import {bundle} from './bundle.mjs'

const {fresh,proposal,shopUnit,auditDistrict,entryGroups,makeBuilding,makeRoad,compileBoxes,canonicalState,
 SceneIndex,estateLayout,auditEstate,initialView,serialize,parseProject,createSession,gradedRoad}=bundle(`
 export {fresh,initialView,serialize,parseProject} from './src/model'
 export {createSession} from './mcp/session'
 export {gradedRoad} from './engine/index.ts'
 export {proposal} from './src/planner'
 export {shopUnit} from './src/districts/shaded'
 export {auditDistrict,entryGroups} from './src/district-audit'
 export {SceneIndex} from './src/spatial'
 export {makeBuilding,makeRoad,canonicalState} from './engine/index.ts'
 export {compileBoxes} from './src/structure'
 export {estateLayout} from './src/estate/layout'
 export {auditEstate} from './src/estate/audit'
`)
const p=(x,y,z)=>({x,y,z})
const change=(...boxes)=>compileBoxes('obstruction',p(0,0,0),'检查',
 boxes.map(b=>[...b.slice(0,-1),canonicalState(b.at(-1))]),{cells:0,writes:0,volume:0})
const one=({x,y,z},state='stone')=>change([x,y,z,x,y,z,state])
const near=(objects,params={ids:[objects[0].id]},quick=true,zones=[])=>auditDistrict({
 project:{...fresh(),objects,zones},index:new SceneIndex(objects)
},params,undefined,quick)

test('A02–04 门外检查覆盖各朝向、上平台、梯脚、支撑和扫过的头部空间',async()=>{
 for(const height of [0,1,2,3,4])for(const rotation of [0,90,180,270]){
  const b=makeBuilding('home',-21,64+height,-16,{style:'residential',rotation,entranceDesign:{plinthHeight:height}})
  const {run}=entryGroups(b)[0].lanes[0]
  assert.equal(run.length,height+3)
  assert.equal(run.at(-1).y,65)
  const pass=await near([b])
  assert.equal(pass.summary.pass,1,JSON.stringify(pass.issues))
  const target=run.at(-1)
  const area={minX:target.x,minY:65,minZ:target.z,maxX:target.x,maxY:65,maxZ:target.z}
  assert.equal((await near([b],{area})).summary.pass,1)
  if(height!==4)continue
  const at=run[2],floor={...at,y:at.y-1},sweep={...target,y:target.y+2}
  for(const [point,state] of [[floor,'stone'],[floor,'stone_brick_stairs[facing='+['south','west','north','east'][rotation/90]+']'],
   [sweep,'bricks'],[{...floor,y:65},'air'],[{...target,y:63},'water']]){
   const r=await near([b,one(point,state)])
   assert.equal(r.summary.fail,1,JSON.stringify(r))
   assert.deepEqual(r.issues[0].at,point)
   assert.equal(r.issues[0].entryKey,'main')
  }
  const denied=await near([b],undefined,true,[{...area,minY:64,maxY:64}])
  assert.equal(denied.summary.fail,1)
  assert.ok(denied.issues[0].protected)
 }
})

test('A05 四铺和住宅逐门巡检，选择某个铺门或门面也会复核其余必达入口',async()=>{
 for(const rotation of [0,90,180,270]){
  const operation={...shopUnit().operations()[0],y:64,rotation}
  const objects=proposal(JSON.stringify({operations:[operation]}),fresh()).objects
  const [home,front]=objects
  const groups=entryGroups(home)
  assert.deepEqual(groups.map(e=>e.key),['shop-1','shop-2','shop-3','shop-4','main'])
  assert.equal((await near(objects)).summary.pass,1)
  for(const [i,group] of groups.entries()){
   const blocker=one(group.lanes[0].aisle.at(-1))
   const {x,y,z}=group.lanes[0].door
   const query=i%2?{ids:[front.id]}:{area:{minX:x,minY:y,minZ:z,maxX:x,maxY:y,maxZ:z}}
   const r=await near([...objects,blocker],query)
   assert.equal(r.summary.fail,1)
   assert.equal(r.issues[0].entryKey,group.key)
   assert.equal(r.issues[0].blockerId,blocker.id)
   assert.deepEqual(r.buildings[0].entries.map(e=>e.status),groups.map(g=>g===group?'fail':'pass'))
  }
 }
})

test('A05 商住联动楼整体抬高后五门分别取证，未知碰撞或预算不足保留受影响的门键',async()=>{
 const operation={...shopUnit().operations()[0],y:68,entranceDesign:{plinthHeight:4}}
 const objects=proposal(JSON.stringify({operations:[operation]}),fresh()).objects
 const [b]=objects
 const road=makeRoad('public',[p(-48,64,15),p(48,64,15)],{width:7,sidewalk:3,lamps:false})
 const args={ids:[b.id],includePath:true}
 const pass=await near([...objects,road],args,false)
 assert.equal(pass.summary.pass,1,JSON.stringify(pass.issues))
 const entries=pass.buildings[0].entries
 assert.equal(entries.length,5)
 assert.ok(entries.every(e=>e.status==='pass'&&e.distance===8&&e.path.at(-1).y===65))
 const step=entryGroups(b)[1].lanes[0].run[2]
 const changed=await near([...objects,road,one(step,'mod:unknown')],args,false)
 assert.equal(changed.summary.unknown,1)
 assert.equal(changed.complete,false)
 assert.equal(changed.issues[0].entryKey,'shop-2')
 assert.equal(changed.issues[0].code,'UNKNOWN_COLLISION')
 assert.equal(changed.buildings[0].entries.filter(e=>e.status==='pass').length,4)
 const operations=Array.from({length:3},(_,i)=>({...operation,x:i*200}))
 const homes=proposal(JSON.stringify({operations}),fresh()).objects
 const limited=await near(homes,{ids:homes.filter(o=>o.kind==='building').map(o=>o.id),radius:64},false)
 assert.equal(limited.complete,false)
 assert.ok(limited.issues.some(i=>i.code==='SEARCH_LIMIT'))
 const last=limited.buildings.at(-1)
 assert.equal(last.entries.filter(e=>e.status==='unknown').length,5)
 assert.deepEqual(limited.issues.filter(i=>i.buildingId===last.id).map(i=>[i.code,i.entryKey,i.at]),
  last.entries.map(e=>['SEARCH_LIMIT',e.key,e.entry]))
})

test('A05 同一宽门只算一处入口，按连续可用宽度而非总数判定',async()=>{
 for(const minWidth of [1,2]){
  const building=makeBuilding('shop',0,66,0,{style:'shop',entranceDesign:{plinthHeight:2,entries:[{key:'main',minWidth}]}})
  const [group]=entryGroups(building)
  assert.equal(group.lanes.length,2)
  const result=await near([building,one(group.lanes[0].door)])
  assert.equal(result.buildings[0].entries.length,1)
  assert.equal(result.buildings[0].openWidth,1)
  assert.equal(result.buildings[0].status,minWidth===1?'pass':'fail')
 }
})

test('A05 多门共用快照，每扇门只在指定半径内找人行道',async()=>{
 const operation={...shopUnit().operations()[0],y:64}
 const objects=proposal(JSON.stringify({operations:[operation]}),fresh()).objects
 const road=makeRoad('east',[p(10,64,7),p(30,64,7)],{width:3,sidewalk:1,lamps:false})
 const result=await near([...objects,road],{ids:[objects[0].id],radius:8},false)
 const row=result.buildings[0]
 assert.equal(row.entries[0].status,'not_applicable')
 assert.equal(row.entries.at(-1).status,'pass')
 assert.equal(row.status,'not_applicable')
})

function scene({count=6,width=96,depth=72,side='south',offset=width/2,rise=2,layout='rows',gap=4,thickness=1,extra=[]}={}){
 const alongX=['north','south'].includes(side),sign=['north','west'].includes(side)?-1:1
 const center=sign*(depth/2+gap+6)-(sign<0?1:0)
 const points=[-width/2,width/2].map(a=>alongX?p(a,64,center):p(center,64,a))
 const road=makeRoad('public-'+side,points,{width:7,sidewalk:3,lamps:false})
 const w=(alongX?width:depth)/2,d=(alongX?depth:width)/2
 const estate={version:1,key:'test',boundary:{minX:-w,maxX:w-1,minZ:-d,maxZ:d-1},layout,crowding:45,
  building:{width:17,depth:17,floors:6,plinthHeight:rise},wall:{height:3,postEvery:6,thickness},greenReservePercent:15,
  gates:[{key:'main-'+side,offset},...extra].map(g=>({side,required:true,width:7,targetRoadIds:[road.id],...g}))}
 const spec={estate,seed:5,counts:{residential:count,warehouse:0,shop:0},
  area:{minX:-w-16,maxX:w+15,minZ:-d-16,maxZ:d+15,minY:60,maxY:110}}
 const {items,...layoutInfo}=estateLayout(spec,64,road)
 const project={...fresh(),objects:[road,...items]}
 const record={...layoutInfo,groundY:64,spec}
 return {road,items,project,record,audit:(...extra)=>auditEstate({...project,objects:[...project.objects,...extra]},record)}
}

test('B03/B06 四侧门、移门和紧邻路缘均按脚位连接同一授权人行道',async()=>{
 for(const side of ['north','south','east','west'])for(const offset of [48,56]){
  const {audit,record,road}=scene({side,offset,gap:offset===56?0:4,rise:offset===56?0:2})
  const r=await audit()
  assert.equal(r.access.passed,6,JSON.stringify(r.issues))
  assert.equal(r.complete,true)
  assert.equal(r.gateKey,'main-'+side)
  if(side==='south'&&offset===48)assert.deepEqual(r.targetFoot,p(0,65,40))
  if(offset===56)assert.deepEqual(r.gateOutsideFoot,r.targetFoot)
  for(const b of r.access.buildings){
   assert.deepEqual(b.target,record.target)
   assert.equal(b.roadId,road.id)
   assert.deepEqual(b.path[0],b.start)
   assert.deepEqual(b.path.at(-1),record.target)
   const pos=b.path.findIndex(q=>samePoint(q,r.gateInsideFoot))
   assert.ok(pos>=0)
   assert.deepEqual(b.path[pos+1],r.gateOutsideFoot)
  }
 }
})
const samePoint=(a,b)=>a.x===b.x&&a.y===b.y&&a.z===b.z

test('B06 多层墙全厚度和所有门侧格检查，逐栋给出实际院门证据',async()=>{
 for(const side of ['north','south','east','west'])for(const thickness of [2,3]){
  const {audit,record}=scene({side,thickness,offset:24,extra:[{key:'second',offset:72}]})
  const r=await audit()
  assert.equal(r.access.passed,6,JSON.stringify(r.issues))
  assert.equal(r.issues.length,0)
  assert.deepEqual(r.gates.map(g=>g.status),['pass','pass'])
  assert.deepEqual(r.gates.map(g=>g.targetFoot),record.targets)
  assert.ok(r.gates.every(g=>g.buildingIds.length))
  for(const b of r.access.buildings){
   const gate=r.gates.find(g=>g.gateKey===b.gateKey)
   assert.ok(gate.buildingIds.includes(b.id))
   assert.deepEqual(b.target,gate.targetFoot)
   const i=b.path.findIndex(q=>samePoint(q,gate.gateInsideFoot))
   assert.ok(i>=0)
   assert.deepEqual(b.path[i+1],gate.gateOutsideFoot)
   const {x,y,z}=gate.gateInsideFoot
   assert.equal(Math.abs(gate.gateOutsideFoot.x-x)+Math.abs(gate.gateOutsideFoot.z-z),thickness+1)
   assert.equal(y,65)
  }
 }
 const {audit}=scene({thickness:3})
 for(const z of [33,34,35]){
  const blocked=await audit(one(p(3,67,z)))
  assert.equal(blocked.access.failed,6)
  assert.deepEqual(blocked.issues[0].point,p(3,67,z))
  const hole=await audit(one(p(4,66,z),'air'))
  assert.equal(hole.access.failed,6)
  assert.equal(hole.issues[0].code,'BOUNDARY_LEAK')
 }
})

test('B08 不拼接两处断门。第三处出口可用仍须分别报告必达门和备用门',async()=>{
 const two={offset:24,thickness:3,extra:[{key:'east',offset:72,required:false}]}
 const cut=change([-25,65,37,-23,66,37,'stone'],[23,65,31,25,66,31,'stone'])
 const both=await scene(two).audit(cut)
 assert.equal(both.access.failed,6,JSON.stringify(both.issues))
 assert.deepEqual(both.gates.map(g=>g.status),['fail','fail'])
 assert.deepEqual(both.issues.map(i=>i.level),['error','warning'])
 const {audit}=scene({...two,extra:[...two.extra,{key:'center',offset:48}]})
 const third=await audit(cut)
 assert.deepEqual(third.gates.map(g=>g.status),['fail','fail','pass'])
 assert.equal(third.access.passed,6)
 assert.ok(third.access.buildings.every(b=>b.gateKey==='center'&&samePoint(b.target,p(0,65,40))))
 assert.deepEqual(third.issues.map(i=>[i.level,i.id]),[['error','main-south'],['warning','east']])
 const unknown=await audit(one(p(-24,65,34),'mod:unknown'))
 assert.equal(unknown.complete,false)
 assert.equal(unknown.access.passed,6)
 assert.equal(unknown.gates[0].status,'unknown')
 assert.ok(unknown.issues.some(i=>i.level==='error'&&i.code==='ESTATE_AUDIT_INCOMPLETE'))
 const spare=await audit(one(p(24,65,34),'mod:unknown'))
 assert.equal(spare.complete,true)
 assert.equal(spare.access.passed,6)
 assert.equal(spare.gates[1].status,'unknown')
 assert.ok(spare.issues.length&&spare.issues.every(i=>i.level==='warning'))
})

test('B07/B09 封门、破墙、侵占门侧净空及覆盖道路或院路均不得通过',async()=>{
 const {audit,road,record}=scene()
 for(const [item,code] of [
  [change([-3,65,35,3,67,35,'stone']),'NO_ESTATE_EXIT'],
  [one(p(3,67,35)),'NO_ESTATE_EXIT'],
  [change([-48,65,-36,-48,67,-36,'air']),'BOUNDARY_LEAK'],
  [one(p(0,64,40),road.sidewalkMaterial),'GATE_NO_FRONTAGE'],
  [one(p(0,64,38),'minecraft:smooth_stone'),'NO_ESTATE_EXIT'],
  [one(p(0,65,35),'mod:unknown'),'ESTATE_AUDIT_INCOMPLETE']
 ]){
  const r=await audit(item)
  assert.equal(r.access.passed,0,code)
  assert.equal(r.issues[0].code,code)
  assert.equal(r.complete,code!=='ESTATE_AUDIT_INCOMPLETE')
 }
 const bridge=makeRoad('bridge',[p(-45,70,46),p(45,70,46)],{width:7,sidewalk:3,lamps:false})
 const internal=gradedRoad('private',[p(-40,64,0),p(40,64,0)],'L7',{lamps:false})
 const extra=await audit(bridge,internal)
 assert.equal(extra.access.passed,6)
 assert.ok(extra.access.buildings.every(b=>b.roadId===road.id))
 assert.deepEqual(extra.targetFoot,record.target)
})

test('B10 经过 64 处以上转弯的步行路径先完整复核，再截短展示',async()=>{
 const {audit}=scene({count:1,depth:256})
 const boxes=Array.from({length:45},(_,i)=>{
  const z=20+2*i,x=i%2===0?0:-1
  return [x,65,z,x+1,66,z,'stone']
 })
 const result=await audit(change(...boxes))
 const [b]=result.access.buildings
 assert.equal(b.status,'pass',JSON.stringify(result.issues))
 assert.ok(b.distance>160)
 assert.equal(b.path.length,64)
 assert.equal(b.pathTruncated,true)
 assert.equal(result.truncated,true)
 assert.deepEqual(b.path.slice(-3),[result.gateInsideFoot,result.gateOutsideFoot,result.targetFoot])
 const close=await audit(change(...boxes,[-1,65,104,-1,66,104,'stone']))
 assert.equal(close.access.failed,1)
})

test('B10/B11/B12 32 栋以一个预算过门，超限或取消不会给出成功报告',async()=>{
 const {project,record,audit}=scene({count:32,width:224,depth:192,rise:4,layout:'staggered',thickness:3,
  extra:[{key:'left',offset:32},{key:'other',offset:75},{key:'right',offset:192}]})
 const r=await audit()
 assert.equal(r.access.passed,32,JSON.stringify(r.issues))
 assert.deepEqual(r.gates.map(g=>g.status),['pass','pass','pass','pass'])
 assert.ok(r.access.buildings.some(b=>b.distance>64))
 assert.ok(r.stats.samples<=500000&&r.stats.writes<=500000&&r.stats.visited<=100000)
 assert.ok(r.stats.writes&&r.stats.visited)
 const abort=new AbortController()
 const job=auditEstate(project,record,abort.signal)
 abort.abort()
 await assert.rejects(job,{name:'AbortError'})
 const large=scene({count:6,width:384,depth:256})
 const limited=await large.audit()
 assert.equal(limited.access.unknown,6)
 assert.equal(limited.complete,false)
 assert.match(limited.issues[0].message,/SEARCH_LIMIT/)
 assert.equal(limited.issues[0].cause,'SEARCH_LIMIT')
 const offline=await auditEstate({...project,world:{path:'private-path'}},record)
 assert.equal(offline.access.unknown,32)
 assert.equal(offline.issues[0].cause,'UNKNOWN_CHUNK')
 assert.doesNotMatch(JSON.stringify(offline),/private-path/)
})

test('B11 四门不能重置搜索预算，错误总数和楼栋结论不随展示上限缩减',async()=>{
 const extra=[32,75,192].map(offset=>({offset,key:'spare-'+offset,required:false}))
 const {project,record,audit}=scene({count:32,width:224,depth:192,extra})
 // Cover every free interior cell with a single extra-large walk surface.
 // All four searches see the same snapshot and share 100,000 visits.
 const wide={...change([-111,64,-95,110,64,94,'smooth_stone']),id:record.pathIds[0]}
 const over=await auditEstate({...project,objects:project.objects.map(o=>o.id===wide.id?wide:o)},record)
 assert.equal(over.stats.visited,100000)
 assert.equal(over.complete,false)
 assert.equal(over.access.unknown,32)
 assert.match(over.issues.at(-1).message,/SEARCH_LIMIT/)
 assert.equal(over.issues.at(-1).cause,'SEARCH_LIMIT')
 const boxes=project.objects.filter(o=>o.kind==='building').map(o=>{
  const {x,y,z}=entryGroups(o)[0].lanes[0].door
  return [x,y,z,x,y,z,'bricks']
 })
 for(const {offset} of extra)boxes.push([offset-112,65,95,offset-112,65,95,'stone'])
 const blocked=await audit(change(...boxes))
 assert.equal(blocked.access.failed,32)
 assert.equal(blocked.issueCount,35)
 assert.equal(blocked.truncated,true)
 assert.equal(blocked.issues.length,32)
 assert.ok(blocked.issues.every(i=>i.level==='error'&&i.code==='ENTRY_RUN_BLOCKED'))
})

test('T05 只读巡检按小区键引用已复核数据，独立候选、确认与桌面重开一致',async t=>{
 const temp=await temporary()
 let session,editor,cli,desktop
 t.after(async()=>{
  cli?.close();desktop?.close();editor?.close()
  try{await session?.close()}finally{await temp.cleanup()}
 })
 const {road,record}=scene(),{spec}=record
 await writeFile(join(temp.dir,'roads.mcs'),serialize({...fresh(),objects:[road]},initialView()))
 session=await createSession({root:temp.dir,project:'roads.mcs'})
 cli=await districtClient(tools,session.call)
 const {call}=cli,{revision}=await call('studio_status')
 const {districtId,ready,issues}=await call('plan_district',{...spec,revision})
 assert.ok(ready,JSON.stringify(issues))
 const query={mode:'estateExit',estateKey:spec.estate.key,includePath:true}
 const candidate=await call('inspect_district',{...query,districtId,revision})
 assert.equal(candidate.scope,'candidate')
 assert.equal(candidate.revision,revision)
 assert.equal(candidate.access.passed,6)
 assert.ok(candidate.access.buildings.every(b=>b.path?.length))
 await assert.rejects(call('inspect_district',{...query,revision}),/estateKey/)
 const approved=await call('apply_district',{districtId,revision,confirm:true})
 const saved=await call('save_project',{revision:approved.revision,path:'homes.mcs'})
 const project=parseProject(gunzipSync(await readFile(join(temp.dir,saved.path))).toString('utf8'))
 editor=await districtEditor({project,area:spec.area},initialView())
 desktop=await districtClient(desktopTools,editor.dispatch)
 const wall={type:'structure.add',x:0,y:65,z:35,boxes:[[-3,0,0,3,2,0,'minecraft:bricks']]}
 const blocked=await call('validate_design',{revision:saved.revision,operations:[wall]})
 assert.equal(blocked.valid,false)
 assert.ok(blocked.requiresEstateClosureConfirmation&&blocked.planId,JSON.stringify(blocked.issues))
 const sealed=await call('inspect_district',{...query,revision:saved.revision,planId:blocked.planId})
 assert.equal(sealed.scope,'candidate')
 assert.equal(sealed.access.failed,6)
 assert.equal(sealed.issues[0].code,'NO_ESTATE_EXIT')
 assert.equal(sealed.issues[0].cause,'ENTRY_BLOCKED')
 assert.deepEqual(sealed.issues[0].point,p(-3,65,35))
 for(const host of [cli,desktop]){
  const {revision}=await host.call('studio_status')
  const inspect=args=>host.call('inspect_district',{revision,...query,...args})
  const result=await inspect()
  assert.equal(result.scope,'draft')
  assert.deepEqual(result.access,candidate.access)
  assert.deepEqual(result.gateInsideFoot,candidate.gateInsideFoot)
  const compact=await inspect({includePath:undefined})
  assert.doesNotMatch(JSON.stringify(compact),/"(?:path|pathTruncated|reviewKey|floorPlans|objects|palette|template)":/)
  for(const invalid of [{estateKey:'wrong'},{radius:64},{ids:['public-south']},{boundary:spec.estate.boundary}])
   await assert.rejects(inspect(invalid))
  assert.equal((await host.call('studio_status')).revision,revision)
 }
})
