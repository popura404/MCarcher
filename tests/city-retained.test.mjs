import assert from 'node:assert/strict'
import test from 'node:test'
import {bundle} from './bundle.mjs'
import {citySite,planningContext} from './fixtures/city.mjs'

const {planDistrict,replanDistrict,districtProject,parseProject,serialize,initialView,validateCityPlans,createGrid,
 gradedCells,generate,regionalStreets}=bundle(`
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtProject} from './src/urban/stage'
 export {parseProject,serialize,initialView} from './src/model'
 export {validateCityPlans} from './src/city/records'
 export {createGrid} from './src/terrain/grid'
 export {gradedCells} from './engine/graded.ts'
 export {generate} from './engine/index.ts'
 export {regionalStreets} from './src/city/layout-lock'
`)
const area={minX:-116,minZ:-100,maxX:115,maxZ:99,minY:36,maxY:155}
const context=project=>planningContext({project})
const reopen=p=>parseProject(serialize(p,initialView()))
function valid(c){
 assert.deepEqual(c.issues.filter(i=>i.level==='error'),[])
 assert.ok(c.ready&&c.network.connected&&c.city.routes.every(r=>r.reachable))
 return c
}
let baseline
async function setup(){
 const {project}=citySite()
 // A road outside the selection occupies the unsuffixed ID. It is not
 // part of the proposed city and can be removed separately by its owner.
 project.objects=[{...project.objects[0],id:'city-yard'}]
 project.zones=[]
 const ctx=context(project)
 const c=valid(await planDistrict(ctx,{area,counts:{},connections:[{x:-104,y:64,z:36}],
  city:{water:'new',trees:0,hills:0,biomes:false,beach:false}}))
 const vacant=c.lots.find(l=>l.roadId==='city-south-1'&&l.status==='available')
 assert.ok(vacant&&c.network.roads.some(r=>r.id==='city-yard-1'))
 assert.ok(!Object.hasOwn(c.city.record,'omittedStreets'))
 return {ctx,c,vacant}
}
const district=()=>baseline??=setup()

test('C3 · 仅明确移除的支路跨河深重算和保存重开保持删除，原同名道路独立',async()=>{
 const {ctx,c,vacant}=await district()
 const one=valid(await replanDistrict(ctx,c,{removeRoadIds:['city-yard-1']}))
 assert.deepEqual(one.city.record.omittedStreets,['yard'])
 const two=valid(await replanDistrict(ctx,one,{removeRoadIds:[vacant.roadId]}))
 const revised=valid(await replanDistrict(ctx,two,{city:{params:{depth:3}}}))
 function removed(result){
  assert.deepEqual(result.city.record.omittedStreets,['south-1','yard'])
  assert.ok(!result.network.roads.some(r=>r.id===vacant.roadId||r.id.startsWith('city-yard')))
  const lots=result.lots.filter(l=>l.roadId===vacant.roadId)
  assert.ok(lots.length&&lots.every(l=>!l.buildingId&&l.status==='blocked'))
  assert.deepEqual(result.lots.filter(l=>l.roadId==='city-main'),c.lots.filter(l=>l.roadId==='city-main'))
 }
 for(const review of [two,revised])removed(review)
 const p=reopen(districtProject(ctx.project,revised))
 assert.deepEqual(p.objects[0],ctx.project.objects[0])
 const plan=p.cityPlans[0]
 assert.deepEqual(plan.omittedStreets,['south-1','yard'])
 for(const omittedStreets of [[],['yard','yard'],['bad name'],[null],['__proto__']])
  assert.throws(()=>validateCityPlans([{...plan,omittedStreets}]),/联合规划/)
 const again=context({...p,objects:p.objects.slice(1)})
 const restored=valid(await planDistrict(again,{area,revisit:plan.links[0].id}))
 removed(restored)
 const deep=valid(await replanDistrict(again,restored,{city:{params:{depth:4}}}))
 removed(deep)
 assert.deepEqual(reopen(districtProject(again.project,deep)).cityPlans[0].omittedStreets,plan.omittedStreets)
 assert.ok(!Object.hasOwn(c.city.record,'omittedStreets'))
})

test('C3 · 锁定空地后不得删除临街支路或移动路缘，解除锁定后可改级',async()=>{
 const {ctx,c,vacant}=await district()
 const id=vacant.roadId,lockLotIds=[vacant.id]
 const change={city:{grades:[{id,grade:'L5'}]}}
 for(const edit of [{removeRoadIds:[id]},change]){
  const trial=await replanDistrict(ctx,c,{...edit,lockLotIds})
  const issue=trial.issues.find(i=>i.level==='error'&&i.code==='CITY_LOCK'&&i.id===vacant.id)
  assert.ok(issue?.suggestion&&issue.stage==='lots')
  assert.deepEqual(issue.point,vacant.entry)
  assert.throws(()=>districtProject(ctx.project,trial),/未通过/)
 }
 const narrow=valid(await replanDistrict(ctx,c,change))
 assert.equal(narrow.lots.find(l=>l.id===vacant.id).depth,vacant.depth+1)
 assert.ok(!Object.hasOwn(reopen(districtProject(ctx.project,narrow)).cityPlans[0],'omittedStreets'))
})

test('C3 · 参数临时关闭步道不算显式删路，恢复参数后步道重新出现',async()=>{
 const {ctx,c}=await district()
 const hide=valid(await replanDistrict(ctx,c,{city:{params:{walk:false}}}))
 assert.ok(!hide.network.roads.some(r=>r.id==='city-promenade'))
 assert.ok(!Object.hasOwn(hide.city.record,'omittedStreets'))
 const show=valid(await replanDistrict(ctx,hide,{city:{params:{walk:true}}}))
 assert.deepEqual(show.network,c.network)
 assert.ok(!Object.hasOwn(show.city.record,'omittedStreets'))
})

function shiftOutlet(c,z){
 const river=structuredClone(c.spec.city.river)
 river.at(-1).z=river.at(-2).z=z
 river.at(-3).z=z-30
 return {city:{params:{river}}}
}

test('C3 · 河道淹入锁定空地时报告实际变化列，未锁空地不再作为可用地块',async()=>{
 const {ctx,c}=await district()
 const slot=c.lots.find(l=>l.id==='lot-s-84-65-64')
 assert.equal(slot.status,'available')
 const edit=shiftOutlet(c,55)
 const after=valid(await replanDistrict(ctx,c,edit))
 const p=districtProject(ctx.project,after)
 assert.equal(createGrid(p,area).column(95,65).water,62)
 const blocked=after.lots.find(l=>l.id===slot.id)
 assert.equal(blocked.status,'blocked')
 assert.ok(blocked.reason)
 const source=context(reopen(p))
 const resumed=valid(await planDistrict(source,{area,revisit:p.cityPlans[0].links[0].id}))
 assert.deepEqual(resumed.lots.find(l=>l.id===slot.id),blocked)
 const backed=valid(await replanDistrict(source,resumed,{city:{params:{river:c.spec.city.river}}}))
 const free=backed.lots.find(l=>l.id===slot.id)
 assert.equal(free.status,'available')
 assert.deepEqual(free.sidewalk,slot.sidewalk)
 assert.deepEqual(free.bounds,slot.bounds)
 assert.equal(backed.lots.filter(l=>l.status==='available').length,c.lots.filter(l=>l.status==='available').length)
 const locked=valid(await replanDistrict(ctx,c,{lockLotIds:[slot.id]}))
 const issue=rejected(ctx,await replanDistrict(ctx,locked,edit),'CITY_LOCK',slot.id)
 const {minX,maxX,minZ,maxZ}=slot.bounds,{x,z}=issue.point
 assert.ok(x>=minX&&x<=maxX&&z>=minZ&&z<=maxZ)
 assert.equal(issue.stage,'lots')
 const y=issue.point.y
 assert.notEqual(createGrid(p,area).block(x,y,z),createGrid(districtProject(ctx.project,c),area).block(x,y,z))
 assert.deepEqual(locked.lots.find(l=>l.id===slot.id),slot)
})

test('C3 · 同编号支路缩短使空地失去路缘，锁定与部分跨界地块均拒绝重算',async()=>{
 const {ctx,c}=await district()
 const slot=c.lots.find(l=>l.id==='lot-s-84-65-64')
 const edit=shiftOutlet(c,45)
 const changed=valid(await replanDistrict(ctx,c,edit))
 const grid=createGrid(districtProject(ctx.project,changed),area)
 assert.equal(grid.column(95,65).water,null)
 const paved=result=>gradedCells([result.network.roads.find(s=>s.id===slot.roadId).road])
  .some(cell=>cell.x===slot.sidewalk.x&&cell.z===slot.sidewalk.z)
 assert.ok(paved(c)&&!paved(changed))
 const unavailable=changed.lots.find(l=>l.id===slot.id)
 assert.equal(unavailable.status,'blocked')
 assert.match(unavailable.reason,/临街/)
 for(const limit of [{lockLotIds:[slot.id]},{area:{...area,maxZ:slot.bounds.maxZ-1}},
  {lockAreas:[{...area,minX:slot.bounds.maxX,minZ:slot.bounds.maxZ}]}]){
  const invalid=await replanDistrict(ctx,c,{...edit,...limit})
  const problem=rejected(ctx,invalid,'CITY_LOCK',slot.id)
  assert.equal(problem.stage,'lots')
 }
 const west=valid(await replanDistrict(ctx,c,{...edit,lockLotIds:['lot-s--106-62-64']}))
 assert.deepEqual(west.lots,changed.lots)
})

test('C3 · 锁空地覆盖树冠的新增和撤走，未落入地块的图层变化仍可确认',async()=>{
 const {ctx,c}=await district()
 const slot=c.lots.find(l=>l.id==='lot-s--106-16-64')
 const lockLotIds=[slot.id],plant={city:{params:{trees:40}}}
 const green=valid(await replanDistrict(ctx,c,plant))
 assert.deepEqual(green.lots.find(l=>l.id===slot.id),slot)
 const bare=createGrid(districtProject(ctx.project,c),area)
 const grown=createGrid(districtProject(ctx.project,green),area)
 for(const [base,params] of [[c,plant],[green,{city:{params:{trees:0}}}]]){
  const trial=await replanDistrict(ctx,base,{...params,lockLotIds})
  const {x,y,z}=rejected(ctx,trial,'CITY_LOCK',slot.id).point
  assert.ok(y>slot.y&&x>=slot.bounds.minX&&x<=slot.bounds.maxX&&z>=slot.bounds.minZ&&z<=slot.bounds.maxZ)
  assert.notEqual(grown.block(x,y,z),bare.block(x,y,z))
 }
 const deeper=valid(await replanDistrict(ctx,c,{lockLotIds,city:{params:{depth:3}}}))
 assert.deepEqual(deeper.lots.find(l=>l.id===slot.id),slot)
})

test('C3 · 复原河道可恢复原临街地块，但不重启已排除地块的分配',async()=>{
 const {ctx,c}=await district()
 const id='lot-s-84-65-64'
 const omit=valid(await replanDistrict(ctx,c,{excludedLotIds:[id]}))
 const water=valid(await replanDistrict(ctx,omit,shiftOutlet(c,55)))
 assert.equal(water.lots.find(l=>l.id===id).status,'blocked')
 const back=valid(await replanDistrict(ctx,water,{city:{params:{river:c.spec.city.river}}}))
 assert.deepEqual(back.lots.find(l=>l.id===id),omit.lots.find(l=>l.id===id))
})

test('C3 · 改级后不足最小可建进深的空地停用，恢复原断面后重新核定',async()=>{
 const {ctx,c}=await district()
 const slot=c.lots.find(l=>l.roadId==='city-main'&&l.depth===11&&l.status==='available')
 const grade=value=>({city:{grades:[{id:slot.roadId,grade:value}]}})
 const broad=valid(await replanDistrict(ctx,c,grade('L3')))
 const shallow=broad.lots.find(l=>l.id===slot.id)
 assert.equal(shallow.status,'blocked')
 assert.match(shallow.reason,/进深不足/)
 assert.ok(broad.lots.every(l=>l.status!=='available'||l.depth>=11))
 const restored=valid(await replanDistrict(ctx,broad,grade('L4')))
 const free=restored.lots.find(l=>l.id===slot.id)
 assert.equal(free.status,'available')
 assert.deepEqual(free.sidewalk,slot.sidewalk)
 assert.deepEqual(free.bounds,slot.bounds)
})

test('C3 · 东端局部改线仅在锁区的合并路面、地基、灯具和接点均不变时放行',async()=>{
 const {ctx,c}=await district()
 const river=structuredClone(c.spec.city.river)
 river.at(-1).z=river.at(-2).z=5
 const edit={area:{...area,minX:40},lockAreas:[{...area,maxX:39}],city:{params:{river}}}
 const changed=valid(await replanDistrict(ctx,c,edit))
 const road=result=>result.items.find(o=>o.id==='city-boulevard')
 const a=road(c),b=road(changed)
 assert.notDeepEqual(a.points,b.points)
 function writes(result){
  const cells=new Map()
  generate(result.items.filter(o=>o.kind==='road'),(x,y,z,s)=>cells.set([x,y,z].join(),s),edit.lockAreas[0])
  return cells
 }
 const protectedCells=writes(c)
 assert.ok(protectedCells.size>1000)
 assert.deepEqual(writes(changed),protectedCells)
 const less=await replanDistrict(ctx,c,{...edit,area:{...area,minX:41},lockAreas:[{...area,maxX:40}]})
 const conflict=rejected(ctx,less,'CITY_LOCK',a.id)
 assert.equal(conflict.point.x,40)
 assert.equal(conflict.stage,'network')
 const locked=await replanDistrict(ctx,c,{...edit,city:{...edit.city,lockIds:[a.id]}})
 rejected(ctx,locked,'CITY_LOCK',a.id)
 const guard=regionalStreets(c,changed,edit,ctx.project)
 for(const mutate of [
  r=>{r.network.ports[0].end='reserve'},
  r=>{r.network.turns.push({to:'city-collector',at:r.points[7],allow:false})},
  r=>{r.network.direction='forward'},
  r=>{r.network.works=[{x:-51,z:-10,lo:62,hi:63,role:'support',state:'minecraft:stone'}]},
  r=>{r.lampMaterial='minecraft:glowstone'}
 ]){
  const changedPolicy=structuredClone(b)
  mutate(changedPolicy)
  assert.equal(guard(a,changedPolicy,a.points[0])?.id,a.id)
 }
})

let occupied
async function populated(){
 const {ctx,c:base}=await district()
 const counts={warehouse:2,residential:3,shop:1}
 const c=valid(await planDistrict(ctx,{...base.spec,counts}))
 const road='city-south-1'
 const displaced=c.lots.filter(l=>l.buildingId&&l.roadId===road)
 assert.ok(displaced.some(l=>l.use==='warehouse')&&displaced.some(l=>l.use==='residential'))
 assert.ok(c.lots.some(l=>l.use==='warehouse'&&l.roadId!==road))
 return {ctx,c,road,displaced,edit:{removeRoadIds:[road],rebuildAffected:true}}
}
const settlement=()=>occupied??=populated()
function rejected(ctx,trial,code='ROAD_DEPENDENCY',id){
 const issue=trial.issues.find(i=>i.level==='error'&&i.code===code&&(!id||id===i.id))
 assert.ok(issue?.point&&issue.suggestion&&issue.id,JSON.stringify(trial.issues.filter(i=>i.level==='error')))
 assert.equal(trial.ready,false)
 assert.throws(()=>districtProject(ctx.project,trial),/未通过/)
 return issue
}

test('C3 · 明确允许后仅重排失去支路的住宅及仓库，复核新货运、人行和附属构件',async()=>{
 const {ctx,c,road,displaced,edit}=await settlement()
 rejected(ctx,await replanDistrict(ctx,c,{removeRoadIds:[road]}))
 const next=valid(await replanDistrict(ctx,c,edit))
 assert.deepEqual(next.placed,c.placed)
 assert.equal(next.access.passed,6)
 assert.ok(next.city.routes.some(q=>q.mode==='freight'&&q.building))
 assert.ok(next.city.routes.some(q=>q.mode==='walk'&&q.building))
 assert.ok(next.city.routes.every(q=>!q.roads.includes(road)))
 assert.ok(next.diff.removed.includes(road))
 const moved=new Set(displaced.map(l=>l.buildingId))
 for(const o of c.items){
  if(o.id===road)continue
  if(moved.has(o.id)||moved.has(o.binding?.parentId)){
   assert.ok(next.diff.removed.includes(o.id)&&next.diff.affected.includes(o.id))
  }else assert.deepEqual(next.items.find(item=>item.id===o.id),o)
 }
 assert.ok(next.lots.filter(l=>l.roadId===road).every(l=>l.status==='blocked'&&!l.buildingId))
 const saved=reopen(districtProject(ctx.project,next))
 const restored=valid(await planDistrict(context(saved),{area,revisit:saved.cityPlans[0].links[0].id}))
 assert.deepEqual(restored.items,next.items)
 assert.equal(restored.access.passed,6)
})

test('C4 · 重排保留锁定、用途和范围约束，建议目标也不能借删路掩盖失去的入口',async()=>{
 const {ctx,c,road,displaced,edit}=await settlement()
 const lot=displaced[0]
 for(const limit of [{lockLotIds:[lot.id]},{city:{lockIds:[lot.buildingId]}},{lockAreas:[lot.bounds]},
  {area:{...area,maxZ:lot.bounds.minZ-1}},{uses:['shop']}]){
  if(limit.lockAreas)limit.lockAreas=[{...lot.bounds,minY:area.minY,maxY:area.maxY}]
  const trial=await replanDistrict(ctx,c,{...edit,...limit})
  const issue=rejected(ctx,trial,'ROAD_DEPENDENCY',lot.buildingId)
  assert.deepEqual(issue.point,lot.entry)
 }
 const pinned=c.lots.filter(l=>l.roadId!==road&&!l.buildingId).map(l=>l.id)
 const impossible=await replanDistrict(ctx,c,{...edit,lockLotIds:pinned,city:{params:{required:false}}})
 assert.match(rejected(ctx,impossible,'ROAD_DEPENDENCY',road).message,/替代地块/)
 const trunk=await replanDistrict(ctx,c,{removeRoadIds:['city-main'],rebuildAffected:true})
 rejected(ctx,trunk,'ROAD_REQUIRED','city-main')
 assert.ok(districtProject(ctx.project,c))
})

test('C6 · 已保存的手工修改不能通过允许重排覆盖',async()=>{
 const {ctx,c,displaced,edit}=await settlement()
 const saved=reopen(districtProject(ctx.project,c))
 const id=displaced.find(l=>l.use==='warehouse').buildingId
 const changed=saved.objects.find(o=>o.id===id)
 changed.name='手改保留的装卸楼'
 const source=context(saved)
 const restored=valid(await planDistrict(source,{area,revisit:saved.cityPlans[0].links[0].id}))
 rejected(source,await replanDistrict(source,restored,edit),'CITY_MANUAL',id)
 assert.equal(changed.name,'手改保留的装卸楼')
 assert.deepEqual(reopen(districtProject(saved,restored)).objects,saved.objects)
})
