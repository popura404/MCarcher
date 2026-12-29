import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'

const {planDistrict,replanDistrict,districtProject,districtSpec,savedEstates,parseProject,serialize,
 initialView,archiveDelta,archiveSnapshot,gradedRoad,generate,buildingGroundY,buildingEntrances}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {districtSpec} from './src/urban/spec'
 export {savedEstates} from './src/estate/spec'
 export {serialize,parseProject,initialView} from './src/model'
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {gradedRoad,generate,buildingGroundY,buildingEntrances} from './engine/index.ts'
`)
const save=p=>serialize(p,initialView())
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const commit=(p,c)=>parseProject(save(districtProject(p,structuredClone(c))))
const history=(before,after)=>archiveSnapshot(before,structuredClone(archiveDelta(before,after)))
const change=(p,c,estate,options)=>replanDistrict(context(p),c,{estate},options)
const home=(p,n)=>p.objects.find(o=>o.id===p.estates[0].ids['home-'+n])
function reopen(p){
 const [{area,revisit}]=savedEstates(p)
 return planDistrict(context(p),{area,revisit})
}
async function site(size=6,count=size){
 const {project,spec,ctx}=estateSite(size)
 spec.counts.residential=count
 const first=await planDistrict(ctx,spec)
 ready(first)
 return commit(project,first)
}

test('原址 6 → 9 → 6 · 楼号、院墙、分组和引用按真实 ID 更新，保存重开与整组撤销重做一致',async()=>{
 const six=await site(),snapshot=save(six),r=six.estates[0]
 const more=await change(six,await reopen(six),{count:9})
 ready(more)
 assert.deepEqual(more.estate.record.groups.map(g=>g.length),[5,4])
 assert.deepEqual(more.estate.record.groups.flat().slice(0,6),r.groups.flat())
 assert.deepEqual(more.diff.added,more.estate.record.groups.flat().slice(6))
 assert.equal(more.diff.changed.length,8)
 assert.deepEqual(more.diff.retained,r.wallIds)
 assert.equal(more.access.passed,9)
 assert.equal(save(six),snapshot)
 const nine=commit(six,more),again=await reopen(nine)
 ready(again)
 assert.equal(again.batches.length,0)
 assert.deepEqual(again.access,more.access)
 assert.deepEqual(nine.objects.slice(0,six.objects.length).map(o=>o.id),six.objects.map(o=>o.id))
 const less=await change(nine,again,{count:6})
 ready(less)
 assert.deepEqual(less.estate.removed,more.diff.added)
 assert.deepEqual(less.diff.removed,more.diff.added)
 assert.equal(less.access.passed,6)
 const forged=structuredClone(less)
 forged.estate.removed[0]=r.groups[0][0]
 assert.throws(()=>districtProject(nine,forged))
 const back=commit(nine,less)
 assert.equal(save(back)===snapshot,true)
 const undo=history(back,nine)
 assert.equal(save(undo)===save(nine),true)
 assert.equal(save(history(undo,back))===snapshot,true)
 const gate=await change(back,await reopen(back),{gateOffset:56})
 ready(gate)
 assert.deepEqual(gate.diff.changed,[r.ids['wall-south'],r.ids['path-gate']])
})

test('连续试算 · 新楼临时 ID 一致，拥挤度不改配额，缩编按原工程决定实际移除量',async()=>{
 const p=await site(),before=save(p),base=await reopen(p)
 const nine=await change(p,base,{count:9,crowding:90})
 ready(nine)
 const compact=await change(p,nine,{crowding:100})
 ready(compact)
 assert.equal(compact.spec.counts.residential,9)
 assert.equal(compact.spec.estate.crowding,100)
 assert.deepEqual(compact.ids,nine.ids)
 const smaller=await change(p,compact,{count:5,crowding:65})
 ready(smaller)
 assert.equal(smaller.diff.removed.length,4)
 assert.deepEqual(smaller.estate.removed,[home(p,6).id])
 const q=commit(p,smaller)
 assert.equal(q.estates[0].spec.counts.residential,5)
 assert.equal(q.objects.filter(o=>o.kind==='building').length,5)
 ready(await reopen(q))
 const restored=await change(p,smaller,{count:6,crowding:45})
 ready(restored)
 assert.equal(restored.batches.length,0)
 assert.equal(save(commit(p,restored))===before,true)
})

test('受保护的楼栋不能移位、删除或悄悄恢复，锁定但未变动的院墙保留原对象',async()=>{
 const p=await site(9)
 for(const [n,props] of [[1,{locked:true}],[9,{locked:true}],[9,{floorPlans:{2:{finish:'warm'}}}],[2,{floors:3}]]){
  const q=structuredClone(p),o=home(q,n)
  Object.assign(o,props)
  const before=save(q),base=await reopen(q)
  ready(base)
  const denied=await change(q,base,{count:6})
  assert.ok(!denied.ready&&denied.issues.some(i=>i.message.includes(o.id)))
  assert.throws(()=>districtProject(q,denied))
  assert.equal(save(q),before)
 }
 const missing=structuredClone(p),tail=home(missing,9)
 missing.objects=missing.objects.filter(o=>o!==tail)
 assert.ok(!(await reopen(missing)).ready)
 const wall=p.objects.find(o=>o.id===p.estates[0].wallIds[0])
 wall.locked=true
 const c=await change(p,await reopen(p),{count:6})
 ready(c)
 assert.equal(districtProject(p,c).objects.find(o=>o.id===wall.id),wall)
 home(p,9).locked=true
 assert.throws(()=>districtProject(p,c),/变化/)
})

test('单楼台基 · 原位升降、重铺落脚点，保留手工立面、楼层和其余住宅',async()=>{
 let p=await site()
 const first=home(p,1),id=first.id
 first.facade='ribbon'
 first.floorPlans={2:{finish:'warm'}}
 for(const plinthHeight of [4,0,1,2]){
  const prior=await reopen(p)
  ready(prior)
  const c=await change(p,prior,{home:1,plinthHeight})
  ready(c)
  assert.equal(c.access.passed,6)
  assert.deepEqual(c.diff.changed,[id,c.ids['path-core']])
  const next=districtProject(p,c)
  for(let n=2;n<=6;n++)assert.equal(home(next,n),home(p,n))
  p=parseProject(save(next))
  const o=home(p,1),door=buildingEntrances(o)[0]
  assert.deepEqual([o.id,o.x,o.z,o.facade,o.floorPlans],[id,first.x,first.z,first.facade,first.floorPlans])
  assert.equal(o.y,64+plinthHeight)
  assert.equal(buildingGroundY(o),64)
  const cells=new Map()
  generate(p.objects,(x,y,z,state)=>{if(x===door.x&&y>=64&&z>=door.z)cells.set([y,z].join(),state)})
  assert.equal(cells.get([64,door.z+3+plinthHeight].join()),'minecraft:smooth_stone')
  for(let i=0;i<plinthHeight;i++)
   assert.match(cells.get([64+plinthHeight-i,door.z+3+i].join()),/stone_brick_stairs.*facing=north/)
 }
 assert.ok(!('plinths' in p.estates[0].spec.estate))
 home(p,1).locked=true
 const q=await change(p,await reopen(p),{home:1,plinthHeight:4})
 assert.ok(!q.ready&&q.issues.some(i=>i.message.includes(id)))
})

test('台基与配额的输入和存档限制，缩编不会留下越界楼号',async()=>{
 const {project,spec}=estateSite()
 for(const plinths of [[],[{home:7,plinthHeight:1}],[{home:1,plinthHeight:5}],
  [{home:1,plinthHeight:1},{home:1,plinthHeight:2}],[{home:2,plinthHeight:1,unknown:true}]]){
  assert.throws(()=>districtSpec(project,{...spec,estate:{...spec.estate,plinths}}))
 }
 const p=await site(),base=await reopen(p)
 for(const v of [{count:0},{count:33},{count:6.5},{count:'9'},{crowding:-1},{crowding:101},{count:9,home:1},
  {home:0,plinthHeight:0},{home:1,plinthHeight:5},{home:1,plinthHeight:1,facade:'classic'}])
  await assert.rejects(change(p,base,v))
 const a=await change(p,base,{home:6,plinthHeight:4}),b=await change(p,a,{home:1,plinthHeight:1})
 ready(b)
 const q=commit(p,b),e=q.estates[0].spec.estate
 assert.deepEqual(e.plinths,[{home:1,plinthHeight:1},{home:6,plinthHeight:4}])
 const small=await change(q,await reopen(q),{count:3})
 ready(small)
 assert.deepEqual(commit(q,small).estates[0].spec.estate.plinths,[e.plinths[0]])
 const doc=JSON.parse(save(q))
 doc.estates[0].spec.estate.plinths[1].home=7
 assert.throws(()=>parseProject(JSON.stringify(doc)))
})

test('大院增至 32 栋 · 多批确认和取消均只作用于完整方案',async()=>{
 const p=await site(32,6),before=save(p),base=await reopen(p)
 const c=await change(p,base,{count:32})
 ready(c)
 assert.deepEqual(c.estate.record.groups.map(g=>g.length),[8,8,8,8])
 assert.deepEqual(c.batches.map(b=>b.ids.length),[32,2])
 assert.equal(c.access.passed,32)
 ready(await reopen(commit(p,c)))
 const controller=new AbortController()
 await assert.rejects(change(p,base,{count:32},{signal:controller.signal,onProgress(stage,index){
  if(stage==='分批复核'&&index===1)controller.abort()
 }}),{name:'AbortError'})
 assert.equal(save(p),before)
})

test('原址布局保留避开建筑和铺装的 L7，穿过主楼或公共步道时须停下',async()=>{
 const {project,spec}=estateSite()
 for(const x of [-43,0]){
  const path=gradedRoad('trail',[-18,18].map(z=>({x,y:64,z})),'L7',{lamps:false})
  const p={...project,objects:[...project.objects,path]},c=await planDistrict(context(p),spec)
  if(x===0)assert.ok(!c.ready&&c.issues.some(i=>i.message.includes('重叠')))
  else{
   ready(c)
   assert.deepEqual(commit(p,c).objects[1],path)
  }
 }
})
