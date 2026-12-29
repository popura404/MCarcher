import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'
import {fourGates} from './fixtures/neighborhood.mjs'

const {planDistrict,replanDistrict,districtProject,serialize,parseProject,initialView,savedEstates,
 archiveDelta,archiveSnapshot,compileBoxes,generate}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {serialize,parseProject,initialView} from './src/model'
 export {savedEstates} from './src/estate/spec'
 export {archiveDelta,archiveSnapshot} from './src/archive'
 export {compileBoxes} from './src/structure'
 export {generate} from './engine/index.ts'
`)
const save=p=>serialize(p,initialView())
const plan=(p,s)=>planDistrict(context(p),s)
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const commit=(p,c)=>{ready(c);return parseProject(save(districtProject(p,c)))}
const offsets=c=>c.spec.estate.gates.map(g=>g.offset)
const box=(id,point)=>compileBoxes(id,point,'保留物件',
 [[0,0,0,0,0,0,'minecraft:oak_leaves[persistent=true]']],{cells:0,writes:0,volume:0})
const change=(p,c,estate)=>replanDistrict(context(p),c,{estate})
function reopen(p){
 const [{area,revisit}]=savedEstates(p)
 return plan(p,{area,revisit})
}
function cleanFailure(p,c){
 assert.equal(c.ready,false)
 assert.deepEqual(c.items,[])
 assert.deepEqual(c.batches,[])
 assert.deepEqual(c.ids,{})
 assert.equal(c.reviewKey,undefined)
 assert.equal(c.placed.residential,0)
 assert.equal(c.shortfall.residential,c.spec.counts.residential)
 assert.throws(()=>districtProject(p,c))
}

test('车行门可查门洞但不能服务步行，混合门按正常入口复核，禁用全部步行出口拒绝',async()=>{
 const {project,spec}=fourGates()
 const gates=spec.estate.gates
 for(const gate of gates)gate.use='vehicle'
 await assert.rejects(plan(project,spec),/必达院门/)
 gates[1].use='rail'
 await assert.rejects(plan(project,spec),/用途/)
 gates[1].use='mixed'
 const c=await plan(project,spec),p=commit(project,c)
 assert.ok(c.estate.evidence.gates.every(g=>g.status==='pass'))
 assert.ok(c.access.buildings.every(b=>b.gateKey==='east'&&b.roadId==='east'))
 assert.equal(c.estate.evidence.gates[0].buildingIds.length,0)
 assert.equal(c.estate.evidence.gates[1].buildingIds.length,6)
 assert.equal(p.estates[0].gateBindings[1].use,'mixed')
 const again=await reopen(p)
 ready(again)
 assert.equal(again.batches.length,0)
 p.estates[0].spec.estate.gates[0].use='mixed'
 assert.throws(()=>parseProject(save(p)))
})

test('B06 · 移门保留路旁门房，门房占用新接驳时阻止移门且旧门仍可用',async()=>{
 for(const x of [12,8]){
  const {project,spec}=estateSite()
  const booth=compileBoxes('booth',{x,y:65,z:36},'原有门房',[
   [0,0,0,0,2,2,'minecraft:bricks'],[2,0,0,2,2,2,'minecraft:bricks'],
   [1,0,0,1,2,0,'minecraft:glass'],[0,3,0,2,3,2,'minecraft:stone']
  ],{cells:0,writes:0,volume:0})
  booth.locked=true
  project.objects.push(booth)
  const p=commit(project,await plan(project,spec)),before=save(p)
  const current=await reopen(p)
  ready(current)
  const next=await change(p,current,{gateOffset:56})
  if(x===8){
   cleanFailure(p,next)
   assert.equal(save(p),before)
   ready(await reopen(p))
  }else{
   const q=commit(p,next)
   assert.equal(next.access.passed,6)
   assert.deepEqual(q.objects.find(o=>o.id==='booth'),p.objects.find(o=>o.id==='booth'))
  }
 }
})

function wallBlocks(p){
 const map=new Map(),[r]=p.estates
 generate(p.objects.filter(o=>r.wallIds.includes(o.id)),(x,y,z,state)=>{
  const key=[x,y,z].join()
  assert.ok(!map.has(key),'院墙重复写入 '+key)
  map.set(key,state)
 })
 return map
}

test('B06 · 四门彩色门牌各占外侧门柱一格，厚墙和矮柱不加宽，关闭后恢复原工程',async()=>{
 for(const [style,thickness,height] of [['brick',1,3],['rail',2,2],['hedge',3,5]]){
  const {project,spec}=fourGates()
  spec.estate.wall={style,thickness,height}
  const first=await plan(project,spec),p=commit(project,first)
  assert.ok(!Object.hasOwn(p.estates[0].spec.estate.wall,'plaques'))
  const edit=await change(p,await reopen(p),{wall:{plaques:true}})
  ready(edit)
  assert.deepEqual(edit.diff.changed,p.estates[0].wallIds)
  assert.deepEqual(edit.access,first.access)
  assert.deepEqual(edit.estate.metrics,first.estate.metrics)
  const q=commit(p,edit),expected=wallBlocks(p)
  assert.equal(q.estates[0].spec.estate.wall.plaques,true)
  for(const sign of [-4,4]){
   expected.set([sign,66,35].join(),'minecraft:red_concrete')
   expected.set([47,66,sign].join(),'minecraft:blue_concrete')
   expected.set([-48,66,sign].join(),'minecraft:yellow_concrete')
   expected.set([sign,66,-36].join(),'minecraft:green_concrete')
  }
  assert.deepEqual(wallBlocks(q),expected)
  const review=await reopen(q)
  ready(review)
  assert.equal(review.batches.length,0)
  const move=await change(q,review,{gateKey:'east',gateOffset:28})
  const moved=wallBlocks(commit(q,move))
  assert.deepEqual(move.diff.changed,[first.ids['wall-east'],first.ids['path-gate']])
  assert.deepEqual([...moved].filter(([,s])=>s==='minecraft:blue_concrete').map(([k])=>k),['47,66,-12','47,66,-4'])
  const restored=commit(q,await change(q,review,{wall:{plaques:false}}))
  assert.equal(save(restored),save(p))
 }
})

test('B06 · 门牌按声明顺序配色，保留锁定墙并拒绝在开放式矮绿篱上挂门牌',async()=>{
 const {project,spec}=estateSite(),[gate]=spec.estate.gates
 spec.estate.gates=[{...gate,width:5,offset:72},{...gate,key:'west',width:3,offset:18}]
 spec.estate.wall={plaques:true}
 const p=commit(project,await plan(project,spec)),blocks=wallBlocks(p)
 for(const x of [21,27])assert.equal(blocks.get([x,66,35].join()),'minecraft:red_concrete')
 for(const x of [-32,-28])assert.equal(blocks.get([x,66,35].join()),'minecraft:blue_concrete')
 const prior=await reopen(p)
 await assert.rejects(change(p,prior,{wall:{style:'openHedge'}}),/门柱/)
 await assert.rejects(change(p,prior,{wall:{plaques:'true'}}),/彩色门牌/)
 const off=await change(p,prior,{wall:{style:'openHedge',plaques:false}})
 const open=commit(p,off)
 assert.ok(!Object.hasOwn(open.estates[0].spec.estate.wall,'plaques'))
 const back=await change(open,await reopen(open),{wall:{style:'brick',plaques:true}})
 assert.deepEqual(wallBlocks(commit(open,back)),blocks)
 p.objects.find(o=>o.id===prior.ids['wall-south']).locked=true
 const before=save(p),blocked=await change(p,await reopen(p),{wall:{plaques:false}})
 cleanFailure(p,blocked)
 assert.ok(blocked.issues.some(i=>i.message.includes('锁定')))
 assert.equal(save(p),before)
 spec.estate.wall.style='openHedge'
 await assert.rejects(plan(project,spec),/门柱/)
})

test('B06 · 自动选位逐面接到指定人行道，显式位置不动，多门避让禁建区及门柱',async()=>{
 const f=fourGates()
 for(const gate of f.spec.estate.gates)delete gate.offset
 const four=await plan(f.project,f.spec)
 ready(four)
 assert.deepEqual(offsets(four),[48,36,36,48])
 assert.deepEqual(four.estate.evidence.gates.map(g=>g.status),Array(4).fill('pass'))
 assert.ok(f.spec.estate.gates.every(g=>!Object.hasOwn(g,'offset')))
 const {project,spec}=estateSite(),g=spec.estate.gates[0]
 spec.noBuild=[{minX:-3,maxX:3,minZ:37,maxZ:38,minY:64,maxY:66}]
 const fixed=await plan(project,spec)
 assert.ok(!fixed.ready)
 assert.deepEqual(offsets(fixed),[48])
 delete g.offset
 spec.estate.gates.push({...g,key:'east'})
 const both=await plan(project,spec)
 ready(both)
 assert.deepEqual(offsets(both),[43,53])
 spec.estate.gates[1].offset=43
 const one=await plan(project,spec)
 ready(one)
 assert.deepEqual(offsets(one),[53,43])
 const p=commit(project,one),again=await reopen(p)
 ready(again)
 assert.deepEqual(offsets(again),[53,43])
 assert.equal(again.batches.length,0)
 // Newly obstructed saved gates do not acquire new offsets on review.
 p.objects.push(box('barrier',{x:5,y:65,z:38}))
 const blocked=await reopen(p)
 assert.ok(!blocked.ready)
 assert.deepEqual(offsets(blocked),[53,43])
})

test('B06 · 自动门位按实际路缘、保留物、授权外框和净宽筛选，不能借用其他道路',async()=>{
 const {project,spec,road}=estateSite(),g=spec.estate.gates[0]
 delete g.offset
 road.points[0].x=11
 const short=await plan(project,spec)
 ready(short)
 assert.ok(short.estate.record.target.x>0)
 const x=short.estate.record.target.x
 project.objects.push(box('keep',{x,y:65,z:38}))
 const clear=await plan(project,spec)
 ready(clear)
 assert.ok(clear.estate.record.target.x>=x+2)
 assert.equal(clear.estate.record.target.z,40)
 spec.area.maxZ=39
 ready(await plan(project,spec))
 spec.area.maxZ=38
 await assert.rejects(plan(project,spec),/自动院门/)
 spec.area.maxZ=54
 project.objects.push({...road,id:'other'})
 road.points=[{x:90,y:64,z:46},{x:105,y:64,z:46}]
 await assert.rejects(plan(project,spec),/自动院门/)
})

test('B06/T01 · 封旧门或闭合绿篱不能盖住先画的锁定植物，回报具体方块且不泄漏私有批次',async()=>{
 for(const open of [false,true]){
  const {project,spec}=estateSite()
  spec.estate.wall={height:5,style:open?'openHedge':'brick'}
  const p=commit(project,await plan(project,spec))
  const q=commit(p,await plan(p,{area:spec.area,street:{roadId:'public-south',yard:true,density:85}}))
  const point=open?{x:-44,y:65,z:-36}:{x:0,y:68,z:35}
  const id=q.streets[0].links[0].id
  q.objects=q.objects.filter(o=>o.id!==id)
  q.objects.unshift({...box(id,point),locked:true})
  const original=parseProject(save(q)),before=save(original)
  const review=await reopen(original)
  ready(review)
  const c=await change(original,review,open?{wall:{style:'brick'}}:{gateOffset:56})
  cleanFailure(original,c)
  const issue=c.issues.find(i=>i.level==='error'&&i.code==='GATE_PLANTS')
  assert.equal(issue.id,id)
  assert.deepEqual(issue.point,point)
  assert.equal(save(original),before)
  const cells=[]
  generate(original.objects,(x,y,z,state)=>{
   if(x===point.x&&y===point.y&&z===point.z)cells.push(state)
  })
  assert.deepEqual(cells,['minecraft:oak_leaves[persistent=true]'])
 }
})

test('T01 · 第二条接驳街的锁定物使整个移门失败，首条街的临时清退不可残留',async()=>{
 const {project,spec}=fourGates()
 let p=commit(project,await plan(project,spec))
 for(const roadId of ['public-south','east']){
  const grow=await plan(p,{area:spec.area,street:{roadId,yard:true,density:85}})
  p=commit(p,grow)
 }
 const edit={gateKey:'east',gateOffset:20},preview=await change(p,await reopen(p),edit)
 ready(preview)
 const [south,east]=p.streets
 const removed=l=>preview.estate.plants.removed.includes(l.id)
 assert.ok(south.links.some(removed))
 const {id}=east.links.find(removed),locked=p.objects.find(o=>o.id===id)
 locked.locked=true
 const before=save(p),failed=await change(p,await reopen(p),edit)
 cleanFailure(p,failed)
 const conflicts=failed.issues.filter(i=>i.code==='GATE_PLANTS')
 assert.equal(conflicts.length,1)
 assert.equal(conflicts[0].id,id)
 assert.equal(conflicts[0].level,'error')
 const cells=new Set()
 generate([locked],(x,y,z)=>cells.add([x,y,z].join()))
 const {x,y,z}=conflicts[0].point
 assert.ok(cells.has([x,y,z].join()))
 assert.equal(save(p),before)
})

test('T02/T03 · 增减后的新楼允许追加，跨层调序会阻止重勘，增量档撤销与重做保持真实顺序',async()=>{
 const {project,spec}=estateSite()
 let p=commit(project,await plan(project,spec))
 for(const count of [9,5,8]){
  const next=commit(p,await change(p,await reopen(p),{count}))
  const history=(from,to)=>archiveSnapshot(from,structuredClone(archiveDelta(from,to)))
  const undone=history(next,p),redone=history(undone,next)
  assert.equal(save(undone),save(p))
  assert.equal(save(redone),save(next))
  p=parseProject(save(redone))
  ready(await reopen(p))
 }
 const ids=p.estates[0].ids
 for(const [a,b] of [['home-1','home-2'],['wall-south','path-gate'],['home-5','wall-east']]){
  const q=structuredClone(p),at=k=>q.objects.findIndex(o=>o.id===ids[k])
  const i=at(a),j=at(b)
  ;[q.objects[i],q.objects[j]]=[q.objects[j],q.objects[i]]
  const before=save(q),failed=await reopen(q)
  cleanFailure(q,failed)
  assert.ok(failed.issues.some(i=>i.code==='ESTATE_SITE'&&i.message.includes('图层顺序')))
  assert.equal(save(q),before)
 }
})
