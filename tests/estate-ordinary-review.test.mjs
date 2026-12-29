import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {estateSite,context} from './fixtures/estate.mjs'

const {planDistrict,replanDistrict,districtProject,reviewEstateRoads,needsEstateRoadReview,assertEstateRoads,
 compileBoxes,initialView,serialize,parseProject,entryGroups,entranceDesign,proposal,updateGroup}=bundle(`
 export {proposal} from './src/planner'
 export {updateGroup} from './src/assembly'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {reviewEstateRoads,needsEstateRoadReview,assertEstateRoads} from './src/estate/road-review'
 export {compileBoxes} from './src/structure'
 export {initialView,serialize,parseProject} from './src/model'
 export {entryGroups} from './src/district-entry'
 export {entranceDesign} from './engine/index.ts'
`)
const encode=p=>serialize(p,initialView())
const restore=p=>parseProject(encode(p))
const replace=(p,id,patch)=>p.objects.map(o=>o.id===id?{...o,...patch}:o)
const block=(id,x,y,z,material='minecraft:bricks',size=[1,1,1])=>compileBoxes(id,{x,y,z},id,
 [[0,0,0,...size.map(v=>v-1),material]],{cells:0,writes:0,volume:0})
const review=(p,...extra)=>reviewEstateRoads(p,[...p.objects,...extra])
const reopen=p=>planDistrict(context(p),{area:p.estates[0].spec.area,revisit:p.estates[0].groups[0][0]})
async function build(){
 const {project,ctx,spec}=estateSite(),c=await planDistrict(ctx,spec)
 assert.ok(c.ready,JSON.stringify(c.issues))
 const p=restore(districtProject(project,c)),[r]=p.estates
 return {p,r,home:p.objects.find(o=>o.id===r.groups[0][0])}
}

test('R2a · 仅新增门洞内的已知实心构件允许提示有意封门，实名定位且默认阻止',async()=>{
 const {p,r}=await build(),before=encode(p)
 const seal=block('seal',-3,65,35,'minecraft:bricks',[7,3,1])
 const closed=await review(p,seal)
 assert.equal(closed.failed,1)
 assert.equal(closed.errors,6)
 assert.equal(closed.complete,true)
 assert.equal(closed.mayConfirmClosure,true)
 assert.deepEqual(closed.closureKeys,[r.spec.estate.key])
 assert.deepEqual(closed.affectedIds,r.groups.flat())
 const [i]=closed.issues
 assert.deepEqual([i.code,i.cause,i.gateKey,i.blockerId],['NO_ESTATE_EXIT','ENTRY_BLOCKED','south-main','seal'])
 assert.deepEqual(i.point,{x:-3,y:65,z:35})
 await assert.rejects(assertEstateRoads(p,[...p.objects,seal]),/south-main.*-3, 65, 35/)
 const damaged=restore({...p,objects:[...p.objects,seal]})
 assert.deepEqual((await reviewEstateRoads(damaged,p.objects)).passedKeys,[r.spec.estate.key])
 for(const extra of [[seal,block('other',21,65,24)],[block('pier',-3,65,34,'minecraft:bricks',[7,3,2])],
  [block('water',0,65,35,'minecraft:water')],[block('unknown',0,65,35,'mod:unknown')]]){
  const result=await review(p,...extra)
  assert.equal(result.passed,0)
  assert.equal(result.mayConfirmClosure,undefined)
 }
 const unsafe=await review({...p,objects:[...p.objects,block('obstacle',0,65,37)]},seal)
 assert.equal(unsafe.mayConfirmClosure,undefined)
 assert.equal(encode(p),before)
})

test('R2b · 普通编辑拒绝改台基或变更托管几何，允许恢复已经损坏的原楼',async()=>{
 const {p,r,home}=await build(),before=encode(p)
 for(const n of [0,1]){
  const objects=replace(p,home.id,{y:64+n,entranceDesign:entranceDesign({plinthHeight:n})})
  const result=await reviewEstateRoads(p,objects)
  assert.equal(result.failed,1)
  assert.equal(result.mayConfirmClosure,undefined)
  const [i]=result.issues
  assert.equal(i.code,'ESTATE_GEOMETRY')
  assert.equal(i.id,home.id)
  assert.match(i.message,/1 号楼.*局部重算 → 单栋台基/)
  const old=restore({...p,objects})
  assert.equal((await reviewEstateRoads(old,p.objects)).passed,1)
 }
 const moved=replace(p,home.id,{x:home.x+1})
 for(const objects of [moved,replace(p,home.id,{hidden:true}),p.objects.filter(o=>o.id!==home.id),
  replace(p,r.pathIds[0],{hidden:true}),replace(p,r.wallIds[0],{z:40}),p.objects.filter(o=>o.id!==r.ids['wall-south']),
  [p.objects[0],p.objects[2],p.objects[1],...p.objects.slice(3)]]){
  const check=await reviewEstateRoads(p,objects)
  assert.equal(check.failed,1)
  assert.equal(check.issues[0].code,'ESTATE_GEOMETRY')
  assert.equal(check.mayConfirmClosure,undefined)
 }
 const lost=await reviewEstateRoads(p,p.objects.filter(o=>o.id!==r.ids['wall-south']))
 assert.ok(lost.issues.some(i=>i.code==='BOUNDARY_LEAK'))
 assert.equal(encode(p),before)
})

test('R2 · 最终叠层、旧新包围盒、院外接驳和保护区变化，远处改动与锁定不重审',async()=>{
 const {p,r}=await build(),far=block('far',300,65,35)
 assert.equal(needsEstateRoadReview(p,[...p.objects,far]),false)
 assert.equal(needsEstateRoadReview(p,replace(p,r.wallIds[0],{locked:true})),false)
 assert.equal(needsEstateRoadReview(p,[...p.objects,block('below',0,62,35)]),true)
 for(const z of [34,35,38,40]){
  const inWay={...far,x:0,z}
  const q={...p,objects:[...p.objects,far]},objects=[...p.objects,inWay]
  const bad=await reviewEstateRoads(q,objects)
  assert.equal(bad.failed,1)
  assert.equal(bad.mayConfirmClosure,undefined)
  assert.equal((await reviewEstateRoads({...p,objects},q.objects)).passed,1)
 }
 const seal=block('seal',0,65,35),air=block('clear',0,65,35,'minecraft:air')
 assert.equal((await review(p,seal,air)).passed,1)
 assert.equal((await review(p,air,seal)).failed,1)
 const stacked={...p,objects:[...p.objects,seal,air]}
 assert.equal((await reviewEstateRoads(stacked,[...p.objects,air,seal])).failed,1)
 const zone={id:'zone',name:'保留',minX:0,maxX:0,minY:64,maxY:67,minZ:37,maxZ:37}
 for(const next of [{...p,ground:63},{...p,zones:[zone]}]){
  assert.equal(needsEstateRoadReview(p,p.objects,next),true)
  assert.equal((await reviewEstateRoads(p,p.objects,undefined,next)).failed,1)
  assert.equal((await reviewEstateRoads(next,p.objects,undefined,p)).passed,1)
 }
 await assert.rejects(reviewEstateRoads(p,[...p.objects,seal],AbortSignal.abort()),{name:'AbortError'})
})

test('R2b · 楼层、手工立面和独立室内家具可重勘、移动院门及调整别栋，不得重写有家具的楼',async()=>{
 const {p,home}=await build()
 const chair=block('chair',home.x+4,home.y+1,home.z+4,'minecraft:oak_planks')
 chair.locked=true
 const objects=[...replace(p,home.id,{floors:3,floorPlans:{2:{finish:'warm'}},wall:'minecraft:bricks'}),chair]
 assert.equal((await reviewEstateRoads(p,objects)).passed,1)
 const q=restore({...p,objects}),first=await reopen(q)
 assert.ok(first.ready,JSON.stringify(first.issues))
 assert.equal(first.batches.length,0)
 for(const estate of [{gateOffset:56},{home:2,plinthHeight:1}]){
  const c=await replanDistrict(context(q),first,{estate})
  assert.ok(c.ready,JSON.stringify(c.issues))
  const next=restore(districtProject(q,c))
  assert.ok((await reopen(next)).ready)
  for(const id of [home.id,chair.id])
   assert.deepEqual(next.objects.find(o=>o.id===id),q.objects.find(o=>o.id===id))
 }
 const bad=await replanDistrict(context(q),first,{estate:{home:1,plinthHeight:1}})
 assert.equal(bad.ready,false)
 assert.ok(bad.issues.some(i=>i.message.includes('chair')))
 const door=entryGroups(home)[0].lanes[0].inside
 for(const [x,y,z] of [[home.x,home.y+1,home.z+4],[home.x+4,home.y,home.z+4],
  [home.x+4,home.y+5,home.z+4],[door.x,door.y,door.z],[0,65,35]]){
  const rejected=await reopen({...p,objects:[...p.objects,{...chair,x,y,z}]})
  assert.equal(rejected.ready,false,JSON.stringify({x,y,z}))
 }
})

test('R2b · 减层不能把高层家具留在新屋顶上方，同批移走或移入保留楼层可重勘',async()=>{
 const {p,home}=await build()
 const chair=block('chair',home.x+4,home.y+26,home.z+4)
 const q={...p,objects:[...p.objects,chair]}
 assert.ok((await reopen(q)).ready)
 const objects=updateGroup(q,{...home,floors:3})
 const result=await reviewEstateRoads(q,objects)
 assert.equal(result.failed,1)
 assert.match(result.issues[0].message,/1 号楼.*chair.*楼层/)
 assert.deepEqual(result.issues[0].point,{x:chair.x,y:chair.y,z:chair.z})
 for(const replacement of [[],[{...chair,x:300}],[{...chair,y:home.y+11}]]){
  const draft=[...objects.filter(o=>o.id!==chair.id),...replacement]
  assert.equal((await reviewEstateRoads(q,draft)).passed,1)
  assert.ok((await reopen(restore({...q,objects:draft}))).ready)
 }
})

test('R2b · 已放置独立家具后仅改外观不会挪动家具，改楼层、墙面或门口冲突仍被拒绝',async()=>{
 const {p,home}=await build()
 const chair=block('chair',home.x+4,home.y+1,home.z+4,'minecraft:oak_planks')
 chair.locked=true
 const furnished={...p,objects:[...p.objects,chair]}
 const set={wall:'minecraft:bricks',facade:'frame'}
 const text=JSON.stringify({operations:[{type:'edit',id:home.id,set}]})
 for(const objects of [updateGroup(furnished,{...home,...set}),proposal(text,furnished).objects]){
  assert.equal(objects.at(-1),chair)
  assert.equal(objects.find(o=>o.id===home.id).wall,set.wall)
  assert.equal((await reviewEstateRoads(furnished,objects)).passed,1)
  assert.ok((await reopen(restore({...furnished,objects}))).ready)
 }
 const door=entryGroups(home)[0].lanes[0].inside
 for(const extra of [{x:home.x},{y:home.y},{y:home.y+5},door,{...door,y:door.y+1},
  {selectionMove:true,manual:true},{includeAir:true}]){
  assert.throws(()=>proposal(text,{...p,objects:[...p.objects,{...chair,...extra}]}),/chair.*重叠/)
 }
 assert.throws(()=>proposal(text,{...p,objects:[chair,...p.objects]}),/chair.*重叠/)
 for(const changes of [{floors:home.floors-1},{split:!home.split},{x:home.x+1}]){
  assert.throws(()=>updateGroup(furnished,{...home,...changes}),/chair.*重叠/)
 }
})
