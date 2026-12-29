import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {fourGates,crossing,blockedCourt} from './fixtures/neighborhood.mjs'
import {context,estateSite} from './fixtures/estate.mjs'
const {planDistrict,replanDistrict,districtProject,savedEstates,serialize,parseProject,initialView,
 auditEstate,generate,districtSpec,plantDigest,auditPark,interpretDistrict,fileFeatures,requiresNewFile}=bundle(`
 export {fileFeatures,requiresNewFile} from './src/assembly-data'
 export {interpretDistrict} from './src/urban/intent'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {savedEstates} from './src/estate/spec'
 export {auditEstate} from './src/estate/audit'
 export {serialize,parseProject,initialView} from './src/model'
 export {plantDigest} from './src/streets/plan'
 export {auditPark} from './src/streets/park'
 export {districtSpec} from './src/urban/spec'
 export {generate} from './engine/index.ts'
`)
const plan=(p,s)=>planDistrict(context(p),s)
const changed=(p,c,estate)=>replanDistrict(context(p),c,{estate})
const reopen=(p,i=0)=>{const {area,revisit}=savedEstates(p)[i];return plan(p,{area,revisit})}
const commit=(p,c)=>parseProject(serialize(districtProject(p,c),initialView()))

const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const byId=(p,id)=>p.objects.find(o=>o.id===id)
const roads={south:'public-south',east:'east',west:'west',north:'north'}
const targets={south:[0,40],east:[52,0],west:[-52,0],north:[0,-40]}

function fourExits(c){
 ready(c)
 assert.equal(c.access.passed,6)
 const {record,evidence}=c.estate
 assert.equal(evidence.gates.length,4)
 for(const [i,g] of evidence.gates.entries()){
  const key=record.spec.estate.gates[i].key,[x,z]=targets[key]
  assert.equal(g.gateKey,key)
  assert.equal(g.status,'pass')
  assert.equal(g.targetRoadId,roads[key])
  assert.deepEqual(g.targetFoot,{x,y:65,z})
  assert.deepEqual(record.targets[i],g.targetFoot)
  assert.deepEqual(new Set(g.buildingIds),new Set(c.access.buildings.filter(b=>b.gateKey===key).map(b=>b.id)))
 }
 for(const b of c.access.buildings)assert.equal(b.roadId,roads[b.gateKey])
}

// Replay actual writes. Adjacent strips may meet, but cannot claim a public
// road cell, a porch or another path's block even if its material is identical.
function exclusive(project,items){
 const occupied=new Map()
 generate(project.objects,(x,y,z)=>occupied.set([x,y,z].join(),'road'))
 for(const o of items)generate([o],(x,y,z)=>{
  const k=[x,y,z].join(),previous=occupied.get(k)
  if(previous&&previous!==o.id)assert.fail('重复占用 '+k+' · '+previous+' / '+o.id)
  occupied.set(k,o.id)
 })
}

test('四面院门分别接入指定道路，旋转主门并改变墙厚和路宽后铺装不重叠',async()=>{
 const {ctx,spec,project}=fourGates(),{gates}=spec.estate
 for(let i=0;i<4;i++){
  const thickness=i||1
  if(i)Object.assign(spec.estate,{wall:{thickness},walk:{mainWidth:2*thickness+1,branchWidth:3},crowding:60})
  const c=await planDistrict(ctx,spec)
  fourExits(c)
  if(!i)assert.deepEqual(new Set(c.access.buildings.map(b=>b.gateKey)),new Set(Object.keys(roads)))
  exclusive(project,c.items)
  const p=commit(project,c),again=await reopen(p)
  fourExits(again)
  assert.equal(again.batches.length,0)
  assert.deepEqual(p.estates[0].target,p.estates[0].targets[0])
  gates.push(gates.shift())
 }
})

test('只比较新建方案，逐一验证另一种布局，不能夹带备选批次或修改复核结论',async()=>{
 const {project,ctx,spec}=estateSite()
 const c=await planDistrict(ctx,spec,{relief:true})
 ready(c)
 const other=await planDistrict(ctx,{...spec,estate:{...spec.estate,layout:'staggered'}})
 ready(other)
 assert.deepEqual(c.estateComparison,{layout:'staggered',result:{
  metrics:other.estate.metrics,passed:6,longest:Math.max(...other.access.buildings.map(b=>b.distance)),
  writes:other.batches.reduce((s,b)=>s+b.writes,0)
 }})
 const p=commit(project,c)
 assert.equal(p.estates[0].spec.estate.layout,'rows')
 assert.equal(p.objects.length,13)
 assert.equal((await planDistrict(context(p),{area:spec.area,revisit:p.estates[0].groups[0][0]},{relief:true})).estateComparison,undefined)
 c.estateComparison.result.passed=0
 assert.throws(()=>districtProject(project,c))
 const controller=new AbortController()
 await assert.rejects(planDistrict(ctx,spec,{relief:true,signal:controller.signal,onProgress(stage){
  if(stage.includes('比较行列'))controller.abort()
 }}),{name:'AbortError'})
 assert.equal(project.objects.length,1)
})

test('无院门绑定的旧工程可原样重勘，首次增加绑定要求另存',async()=>{
 const {project,ctx,spec}=estateSite(),fresh=commit(project,await planDistrict(ctx,spec))
 const older=structuredClone(fresh)
 delete older.estates[0].gateBindings
 const p=parseProject(serialize(older,initialView())),first=await reopen(p)
 ready(first)
 assert.equal(first.batches.length,0)
 assert.equal(first.estate.record.gateBindings,undefined)
 const moved=await changed(p,first,{gateOffset:56})
 ready(moved)
 const next=commit(p,moved)
 assert.ok(requiresNewFile(p.format,next.format,fileFeatures(p),fileFeatures(next)))
 assert.ok(!requiresNewFile(fresh.format,next.format,fileFeatures(fresh),fileFeatures(next)))
 const signs=commit(p,await changed(p,first,{wall:{plaques:true}}))
 assert.ok(requiresNewFile(fresh.format,signs.format,fileFeatures(fresh),fileFeatures(signs)))
 delete signs.estates[0].gateBindings
 assert.throws(()=>parseProject(serialize(signs,initialView())))
})

test('重勘后的中文指令限定院门、楼号和栋数，保留不相关参数',async()=>{
 const {ctx,spec,project}=fourGates(),p=commit(project,await planDistrict(ctx,spec))
 const c=await reopen(p),request=text=>interpretDistrict(p,text,undefined,c)
 ready(c)
 assert.deepEqual(request('房子一栋都别动，只把东门往北挪 8 格').edit.estate,{gateKey:'east',gateOffset:28})
 const raised=request('把 3 号楼的门槛升一格')
 assert.deepEqual(raised.edit.estate,{home:3,plinthHeight:3})
 assert.match(raised.summary,/首层、平台、直梯和支路/)
 assert.deepEqual(request('楼挤一点，层数和数量保持不变').edit.estate,{count:6,crowding:60})
 assert.deepEqual(request('把小区改成九栋').edit.estate,{count:9,crowding:45})
 assert.deepEqual(request('不要商铺，不要围墙，只留矮绿篱').edit.estate,{wall:{style:'openHedge'}})
 for(const prompt of ['只把东门往东挪 8 格','把 3 号楼的门槛升五格','小区改成三十三栋']){
  const result=request(prompt)
  assert.ok(result.questions.length&&!result.edit&&!result.spec)
 }
})

test('开放绿篱保留间隙和正式院门，保存后仍按指定门复核',async()=>{
 const {ctx,spec,project}=fourGates(),base=await planDistrict(ctx,spec)
 const c=await changed(project,base,{wall:{style:'openHedge'}})
 fourExits(c)
 assert.deepEqual(c.diff.changed,base.estate.record.wallIds)
 const p=commit(project,c),r=p.estates[0],wall=new Set()
 generate(r.wallIds.map(id=>byId(p,id)),(x,y,z,state)=>{
  assert.equal(state,'minecraft:oak_leaves[persistent=true]')
  assert.equal(y,65)
  wall.add([x,z].join())
 })
 assert.ok(wall.has('-48,-36'))
 assert.ok(!wall.has('-44,-36'))
 for(let x=-3;x<=3;x++)assert.ok(!wall.has([x,35].join()))
 fourExits(await reopen(p))
 r.targets[1].z++
 assert.throws(()=>parseProject(serialize(p,initialView())),/小区记录/)
})

function preserved(before,after,diff){
 const affected=new Set([...diff.changed,...diff.removed])
 for(const o of before.objects)if(!affected.has(o.id))assert.deepEqual(byId(after,o.id),o)
 for(const id of diff.removed)assert.equal(byId(after,id),undefined)
 assert.deepEqual(after.zones,before.zones)
}

test('南路和东路同时绿化后改东门，清退两路受阻点位并保护锁定成果',async()=>{
 const {ctx,spec,project}=fourGates(),initial=commit(project,await planDistrict(ctx,spec))
 async function grow(p,roadId){
  const c=await plan(p,{area:spec.area,street:{roadId,yard:true,density:85}})
  ready(c)
  return commit(p,c)
 }
 const south=await grow(initial,'public-south'),r=south.estates[0]
 const free=await changed(south,await reopen(south),{gateKey:'east',gateOffset:40})
 ready(free)
 const changedIds=[r.ids['wall-east'],r.ids['path-gate']]
 assert.deepEqual(free.diff.changed,changedIds)
 assert.deepEqual(free.diff.removed,[])
 const p=await grow(south,'east'),edit={gateKey:'east',gateOffset:20}
 const move=await changed(p,await reopen(p),edit)
 ready(move)
 assert.deepEqual(move.diff.changed,changedIds)
 const {plants}=move.estate
 assert.deepEqual(new Set([plants.street,...plants.others].map(s=>s.spec.roadId)),new Set(['public-south','east']))
 assert.deepEqual(move.diff.removed,plants.removed)
 for(const s of p.streets)assert.ok(s.links.some(l=>plants.removed.includes(l.id)))
 const next=commit(p,move)
 preserved(p,next,move.diff)
 assert.equal(next.streets.length,2)
 for(const s of next.streets){
  const old=p.streets.find(o=>o.spec.roadId===s.spec.roadId)
  assert.deepEqual(s.links,old.links.filter(l=>!plants.removed.includes(l.id)))
  for(const l of s.links)assert.equal(plantDigest(byId(next,l.id)),l.digest)
 }
 assert.deepEqual(next.estates[0].targets,r.targets.map((t,i)=>i===1?{...t,z:-16}:t))
 const again=await reopen(next)
 ready(again)
 assert.equal(again.batches.length,0)
 byId(p,plants.removed[0]).locked=true
 const snapshot=serialize(p,initialView()),blocked=await changed(p,await reopen(p),edit)
 assert.equal(blocked.ready,false)
 assert.ok(blocked.issues.some(i=>i.code==='GATE_PLANTS'))
 assert.equal(serialize(p,initialView()),snapshot)
})

test('十字路口联合填充两院一园四栋商住，按道路分配入口和绿化，移动一院大门不影响另一院',async()=>{
 const {project,spec,ctx}=crossing(),c=await planDistrict(ctx,spec)
 ready(c)
 const {estimate,parcels}=c.fill
 assert.deepEqual([estimate.estates,estimate.parks,estimate.frontages,estimate.shops],[2,1,4,16])
 assert.equal(c.access.passed,16)
 const owner=new Map()
 for(const parcel of parcels)for(const id of parcel.ids){
  assert.ok(!owner.has(id))
  owner.set(id,parcel.roadId)
 }
 assert.deepEqual(new Set(owner.keys()),new Set(c.items.map(o=>o.id)))
 for(const b of c.access.buildings)assert.equal(owner.get(b.id),b.roadId)
 const p=commit(project,c)
 for(const o of project.objects)assert.deepEqual(byId(p,o.id),o)
 assert.deepEqual(p.zones,project.zones)
 const [park]=p.landscapes
 assert.equal(park.spec.kind,'park')
 auditPark(p,park.spec,park.area)
 assert.deepEqual(new Set(p.streets.map(s=>s.spec.roadId)),new Set(['avenue','rose']))
 for(const s of p.streets)for(const l of s.links)assert.equal(owner.get(l.id),s.spec.roadId)
 assert.equal(p.estates.length,2)
 for(const [i,r] of p.estates.entries()){
  const [roadId]=r.spec.estate.gates[0].targetRoadIds
  assert.ok(r.groups.flat().every(id=>owner.get(id)===roadId))
  const move=await changed(p,await reopen(p,i),{gateOffset:56})
  ready(move)
  assert.equal(move.estate.plants.street.spec.roadId,roadId)
  assert.ok(move.diff.removed.length>0)
  for(const id of [...move.diff.changed,...move.diff.removed])assert.equal(owner.get(id),roadId)
  const after=commit(p,move)
  preserved(p,after,move.diff)
  const other=q=>q.streets.find(s=>s.spec.roadId!==roadId)
  assert.deepEqual(other(after),other(p))
  assert.deepEqual(after.estates.find(e=>e.spec.estate.key!==r.spec.estate.key),p.estates[1-i])
 }
})

test('石墙封住唯一南门，重开和逐栋审查均定位封堵方块，移除障碍后六栋恢复通行',async()=>{
 const p=parseProject(serialize(await blockedCourt(),initialView()))
 const failed=await reopen(p),point={x:-3,y:65,z:35}
 assert.equal(failed.ready,false)
 const issue=failed.issues.find(i=>i.code==='ESTATE_SITE')
 assert.equal(issue.id,'blocked-gate')
 assert.match(issue.message,/south-main/)
 assert.deepEqual(issue.point,point)
 assert.throws(()=>districtProject(p,failed))
 const audit=await auditEstate(p,p.estates[0])
 assert.equal(audit.access.failed,6)
 assert.equal(audit.access.incomplete,0)
 assert.deepEqual(audit.issues.find(i=>i.code==='NO_ESTATE_EXIT').point,point)
 const clear=await reopen({...p,objects:p.objects.filter(o=>o.id!=='blocked-gate')})
 ready(clear)
 assert.equal(clear.access.passed,6)
})

test('逐面校验门位和目标道路，拒绝重复、超限、缺失或指向反面的道路',async()=>{
 const {project,spec}=fourGates()
 for(const invalid of [
  e=>e.gates[1].offset=78,
  e=>e.gates[1].key='south',
  e=>e.gates.push({...e.gates[0],key:'extra',offset:20}),
  e=>e.gates.forEach(g=>g.required=false),
  e=>e.wall={style:'open'}
 ]){
  const s=structuredClone(spec)
  invalid(s.estate)
  assert.throws(()=>districtSpec(project,s))
 }
 spec.estate.gates[1].targetRoadIds=['west']
 const wrong=await plan(project,spec)
 assert.equal(wrong.ready,false)
 assert.ok(wrong.issues.some(i=>i.code==='ESTATE_SITE'&&i.message.includes('east')))
 const f=crossing()
 for(const ids of [[],['avenue'],['rose','rose'],['absent'],Array.from({length:8},(_,i)=>String(i))]){
  const s=structuredClone(f.spec)
  s.fill.additionalRoadIds=ids
  assert.throws(()=>districtSpec(f.project,s))
 }
 byId(f.project,'rose').hidden=true
 assert.throws(()=>districtSpec(f.project,f.spec))
})
