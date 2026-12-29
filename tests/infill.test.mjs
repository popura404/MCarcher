import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {infillSite,stableDistrict} from './fixtures/infill.mjs'
import {crossing} from './fixtures/neighborhood.mjs'
import {planningContext} from './fixtures/planning.mjs'
import {box,horizontal} from './fixtures/nature.mjs'

const {serialize,parseProject,initialView,design,makeRoad,compileBoxes,planDistrict,replanDistrict,plantDigest,
 districtSpec,districtProject,savedEstates,auditEstate,auditDistrict,auditPark,compileWorld}=bundle(`
 export {serialize,parseProject,initialView,design} from './src/model'
 export {makeRoad} from './engine/index.ts'
 export {compileBoxes} from './src/structure'
 export {planDistrict,replanDistrict} from './src/urban/plan'
 export {districtSpec} from './src/urban/spec'
 export {districtProject} from './src/urban/stage'
 export {savedEstates} from './src/estate/spec'
 export {auditEstate} from './src/estate/audit'
 export {auditDistrict} from './src/district-audit'
 export {auditPark} from './src/streets/park'
 export {plantDigest} from './src/streets/plan'
 export {compileWorld} from './src/compile-worker'
`)
const save=p=>serialize(p,initialView())
const ready=c=>assert.ok(c.ready,JSON.stringify(c.issues))
const run=(project,spec,options)=>planDistrict(planningContext({project}),spec,options)
const reopen=(p,c)=>parseProject(save(districtProject(p,c)))
const at=(x,z)=>x+','+z
function occupied(items){
 const cells=new Set()
 design(items,(x,y,z)=>cells.add(at(x,z)))
 return cells
}

test('E01 · 十字路口同种子复算，任一院原址换年代并换回，邻院、各路树木和商铺不动',async()=>{
 const {project,spec}=crossing()
 const first=await run(project,spec),again=await run(project,structuredClone(spec))
 ready(first);ready(again)
 const stable=c=>save(stableDistrict(structuredClone(districtProject(project,c)),c.items))
 assert.equal(stable(again),stable(first))
 const p=reopen(project,first),before=save(p)
 assert.deepEqual(new Set(p.estates.map(r=>r.spec.estate.gates[0].targetRoadIds[0])),new Set(['avenue','rose']))
 for(const [i,r] of p.estates.entries()){
  const query={area:r.spec.area,revisit:r.groups[0][0]},target=r.spec.estate.gates[0].targetRoadIds[0]
  async function change(source,era){
   const previous=await run(source,query)
   ready(previous)
   const trial=await replanDistrict(planningContext({project:source}),previous,{estate:{era}})
   ready(trial)
   assert.equal(trial.access.passed,r.spec.counts.residential)
   assert.ok(trial.access.buildings.every(b=>b.roadId===target&&b.gateKey===r.spec.estate.gates[0].key))
   return reopen(source,trial)
  }
  const q=await change(p,'factory'),owned=new Set(Object.values(r.ids))
  assert.deepEqual(q.estates[i].ids,r.ids)
  assert.deepEqual(q.estates[1-i],p.estates[1-i])
  assert.deepEqual(q.streets,p.streets)
  assert.deepEqual(q.landscapes,p.landscapes)
  assert.deepEqual(q.objects.filter(o=>!owned.has(o.id)),p.objects.filter(o=>!owned.has(o.id)))
  assert.ok(q.objects.filter(o=>owned.has(o.id)&&o.kind==='building').every(o=>o.facade==='masonry'&&o.floors===5))
  for(const other of q.estates){
   const audit=await auditEstate(q,other),[gate]=other.spec.estate.gates
   assert.equal(audit.access.passed,other.spec.counts.residential)
   assert.ok(audit.access.buildings.every(b=>b.gateKey===gate.key&&b.roadId===gate.targetRoadIds[0]))
  }
  assert.equal(save(await change(q,'nineties')),before)
 }
 assert.equal(save(p),before)
})

test('自动填充 · 两院四座商住楼、园路与场地合成同一候选，逐格核对选区、保护与估算',async()=>{
 const {project,area,spec,ctx}=infillSite(),before=save(project)
 const c=await planDistrict(ctx,spec)
 ready(c)
 const {estimate:m,parcels,estates,landscapes}=c.fill
 assert.deepEqual([m.frontages,m.shops,m.buildings,m.estates,m.parks,m.parking,m.activity],[4,16,16,2,1,1,1])
 assert.equal(m.buildings,c.access.passed)
 assert.ok(m.vacant>0&&parcels.some(p=>p.kind==='vacant'&&!p.ids.length&&p.reason))
 assert.equal(c.items.length,new Set(c.items.map(o=>o.id)).size)
 assert.ok(c.batches.length>1&&c.batches.every(b=>b.ids.length<=32&&b.writes>0))
 assert.deepEqual(c.items.map(o=>o.id),c.batches.flatMap(b=>b.ids))
 assert.deepEqual(c.items.map(o=>o.id),parcels.flatMap(p=>p.ids))
 assert.equal(m.writes,c.batches.reduce((sum,b)=>sum+b.writes,0))
 const removed=occupied(project.objects),added=occupied(c.items),walkIds=new Set(estates.flatMap(r=>r.pathIds))
 for(const r of landscapes)for(const l of r.links)if(l.key.startsWith('path-park-'))walkIds.add(l.id)
 for(const o of c.items)if(o.name==='沿街步道')walkIds.add(o.id)
 assert.equal(m.changedColumns,added.size)
 assert.equal(m.walkColumns,occupied(c.items.filter(o=>walkIds.has(o.id))).size)
 assert.ok(m.coverage>0&&m.coverage<100)
 for(const p of parcels){
  const cells=c.items.filter(o=>p.ids.includes(o.id))
  design(cells,(x,y,z)=>{
   assert.ok(horizontal(area,x,z)&&horizontal(p.bounds,x,z)&&y>=area.minY&&y<=area.maxY)
   assert.ok(!removed.has(at(x,z))&&!horizontal(project.zones[0],x,z))
  })
 }
 assert.equal(save(project),before)
 const changed=structuredClone(c)
 changed.fill.estates[0].target.x++
 assert.throws(()=>districtProject(project,changed))
 const published=reopen(project,c)
 assert.equal(save(project),before)
 assert.deepEqual(published.objects.slice(0,project.objects.length),parseProject(before).objects)
 const comp=await compileWorld({flat:published.ground,name:published.name,items:published.objects,zones:published.zones})
 assert.deepEqual(comp.problems,[])
})

test('自动填充 · 重开后逐店、逐院检查指定道路，错接邻院不能通过，各院及公园可独立重访',async()=>{
 const {project,spec}=infillSite(),c=await run(project,spec)
 ready(c)
 const p=reopen(project,c),ctx=planningContext({project:p})
 const shops=p.objects.filter(o=>o.assembly?.recipe==='shop-house')
 assert.equal(shops.length,4)
 const report=await auditDistrict(ctx,{ids:shops.map(o=>o.id),radius:12,includePath:true})
 for(const b of report.buildings){
  assert.equal(b.entries.length,5)
  assert.ok(b.entries.every(e=>e.status==='pass'&&e.roadId===spec.fill.roadId))
 }
 const visits=savedEstates(p)
 assert.equal(visits.length,2)
 const [a,b]=p.estates
 const foreign={...a,target:b.target,targets:b.targets}
 const invalid=await auditEstate(p,foreign)
 assert.ok(!invalid.complete||invalid.access.passed<a.spec.counts.residential)
 for(const [i,{area,revisit}] of visits.entries()){
  const r=p.estates[i],audit=await auditEstate(p,r)
  assert.ok(audit.complete)
  assert.deepEqual(new Set(audit.gates.flatMap(g=>g.buildingIds)),new Set(r.groups.flat()))
  assert.ok(audit.access.buildings.every(o=>o.gateKey===r.spec.estate.gates[0].key&&o.roadId===spec.fill.roadId))
  const again=await planDistrict(ctx,{area,revisit})
  ready(again)
  assert.equal(again.batches.length,0)
  const revision=await replanDistrict(ctx,again,{estate:{home:1,facade:'loggia'}})
  ready(revision)
  const after=reopen(p,revision)
  const other=p.estates[1-i]
  for(const id of Object.values(other.ids))assert.deepEqual(after.objects.find(o=>o.id===id),p.objects.find(o=>o.id===id))
  assert.deepEqual(after.landscapes,p.landscapes)
  assert.deepEqual(after.streets,p.streets)
 }
 const [park]=p.landscapes
 auditPark(p,park.spec,park.area)
 const again=await planDistrict(ctx,{area:park.area,landscape:park.spec})
 ready(again)
 assert.equal(again.batches.length,0)
})

test('自动填充 · 只种新院，按真实编号保存树木与设施，移门仅处理本院冲突物',async()=>{
 const {project,spec,fill,area}=infillSite()
 const off={...spec,fill:{...fill,planting:false}}
 assert.equal(Object.hasOwn(districtSpec(project,off).fill,'planting'),false)
 const bare=await run(project,off),c=await run(project,spec)
 ready(bare);ready(c)
 assert.equal(bare.fill.street,undefined)
 assert.equal(c.fill.estimate.walkColumns,bare.fill.estimate.walkColumns)
 const p=reopen(project,c),[street]=p.streets
 assert.deepEqual(street,c.fill.street)
 assert.deepEqual(street.area,area)
 assert.equal(street.spec.roadId,fill.roadId)
 assert.equal(street.spec.yard,true)
 assert.ok(street.links.length>0&&street.links.length<=256)
 const byId=new Map(p.objects.map(o=>[o.id,o]))
 const links=new Map(street.links.map(l=>[l.id,l]))
 assert.equal(bare.items.length+links.size,c.items.length)
 for(const r of p.estates){
  const lot=c.fill.parcels.find(q=>q.ids.includes(r.ids['home-1']))
  const plants=lot.ids.filter(id=>links.has(id))
  assert.ok(plants.some(id=>links.get(id).key.startsWith('tree-')))
  assert.ok(plants.some(id=>/^(lamp|box|seat)-/.test(links.get(id).key)))
  const occupiedCells=new Set()
  design([...r.pathIds,...r.wallIds,...r.groups.flat()].map(id=>byId.get(id)),(x,y,z)=>occupiedCells.add([x,y,z].join()))
  for(const id of plants){
   const o=byId.get(id),l=links.get(id)
   assert.ok(l.key.includes('-yard-')&&o.kind==='prefab')
   assert.equal(l.digest,plantDigest(o))
   assert.equal(c.ids[l.key],id)
   design([o],(x,y,z)=>{
    assert.ok(horizontal(r.spec.estate.boundary,x,z))
    assert.ok(!occupiedCells.has([x,y,z].join()))
   })
   links.delete(id)
  }
 }
 assert.equal(links.size,0)
 const ctx=planningContext({project:p}),[first]=savedEstates(p)
 const prior=await planDistrict(ctx,{area:first.area,revisit:first.revisit})
 const move=await replanDistrict(ctx,prior,{estate:{gateOffset:56}})
 ready(move)
 const {changed,removed}=move.estate.plants
 const modified=new Set([...changed,...removed])
 assert.ok(modified.size>0&&modified.size<street.links.length)
 const after=reopen(p,move)
 for(const l of street.links){
  const o=byId.get(l.id)
  if(modified.has(l.id))assert.ok(horizontal(first.estate.boundary,o.x,o.z))
  else assert.deepEqual(after.objects.find(obj=>obj.id===l.id),o)
 }
 // An absent tree in another court still belongs to that court's record.
 const remote=street.links.find(l=>{
  const o=byId.get(l.id)
  return l.key.startsWith('tree-')&&!horizontal(first.estate.boundary,o.x,o.z)
 })
 const missing={...p,objects:p.objects.filter(o=>o.id!==remote.id)}
 const next=planningContext({project:missing})
 const again=await planDistrict(next,{area:first.area,revisit:first.revisit})
 const shifted=await replanDistrict(next,again,{estate:{gateOffset:56}})
 ready(shifted)
 assert.deepEqual(reopen(missing,shifted).streets,after.streets)
 byId.get([...modified][0]).locked=true
 const guarded=await planDistrict(ctx,{area:first.area,revisit:first.revisit})
 ready(guarded)
 const refused=await replanDistrict(ctx,guarded,{estate:{gateOffset:56}})
 assert.ok(!refused.ready&&refused.issues.some(o=>o.code==='GATE_PLANTS'))
})

test('自动填充 · 同路已有街道绿化时跳过院内种植，原草稿与已锁定树木保持不变',async()=>{
 const {project,spec}=infillSite()
 const prior=await run(project,{street:{roadId:spec.fill.roadId,density:90},area:box(-140,-117,-22,22)})
 ready(prior)
 const p=reopen(project,prior)
 const [link]=p.streets[0].links
 p.objects.find(o=>o.id===link.id).locked=true
 const before=save(p),next=await run(p,spec)
 ready(next)
 assert.ok(next.fill.estates.length>0&&next.issues.some(o=>o.code==='FILL_PLANTING'))
 assert.equal(next.fill.street,undefined)
 const after=reopen(p,next)
 assert.deepEqual(after.streets,p.streets)
 assert.deepEqual(after.objects.slice(0,p.objects.length),p.objects)
 assert.equal(save(p),before)
})

test('自动填充 · 五种年代、竖向偶数路宽、禁建与保留，避开隐藏构件和交叉路',async()=>{
 for(const era of ['factory','nineties','garden','tower','renewal']){
  const {project,spec}=infillSite(era)
  const c=await run(project,spec)
  ready(c)
  assert.equal(c.fill.estates.length,2)
  assert.ok(c.fill.estates.every(r=>r.spec.estate.era===era))
  if(era==='garden'||era==='tower')assert.ok(c.fill.estates.every(r=>r.targets.length===2))
  assert.equal(c.access.passed,c.fill.estimate.buildings)
 }
 const {project,spec}=infillSite('factory')
 const road=makeRoad('avenue',[100,-100].map(z=>({x:0,y:64,z})),{width:8,sidewalk:3,lamps:true})
 const cross=makeRoad('cross',[-99,99].map(x=>({x,y:64,z:14})),{width:7,sidewalk:2})
 const locked={...compileBoxes('retained',{x:21,y:64,z:39},'原建筑',
  [[0,0,0,17,4,8,'minecraft:stone']],{cells:0,writes:0,volume:0}),locked:true,hidden:true}
 const noBuild=box(-82,-68,-51,-37)
 const p={...project,objects:[road,cross,locked],zones:[]}
 const q=await run(p,{...spec,noBuild:[noBuild],keepIds:[locked.id]})
 ready(q)
 assert.ok(q.fill.estimate.frontages>0)
 const fixed=occupied([road,cross,{...locked,hidden:false}])
 design(q.items,(x,_y,z)=>assert.ok(!fixed.has(at(x,z))&&!horizontal(noBuild,x,z)))
})

test('自动填充 · 小地块保留取舍原因，单侧人行道可在选区外一格，不能越过空隙或禁建区',async()=>{
 const {project,spec}=infillSite()
 const small=await run(project,{...spec,area:box(-12,-1,9,25)})
 ready(small)
 assert.equal(small.fill.estimate.activity,1)
 assert.ok(small.issues.some(i=>i.code==='FILL_FRONTAGE')&&small.issues.some(i=>i.code==='FILL_ESTATE'))
 for(const area of [box(-10,-1,9,25),box(-48,-1,10,42),box(-48,-1,9,42,65,80)]){
  const c=await run(project,{...spec,area})
  assert.ok(!c.ready&&!c.items.length)
  assert.throws(()=>districtProject(project,c))
 }
 const area=box(-48,-1,9,42),empty=await run(project,{...spec,area,noBuild:[area]})
 assert.ok(!empty.ready&&!empty.items.length)
 const road={...project.objects[0],sidewalkProfile:undefined,sidewalkMaterial:'minecraft:air'}
 const unsafe=await run({...project,objects:[road]},{...spec,area})
 assert.ok(!unsafe.ready&&!unsafe.items.length)
})

test('自动填充 · 上限分批复核，四个分院的同侧双门与楼位可重放',async()=>{
 const {project,fill}=infillSite('tower')
 const road=makeRoad(fill.roadId,[-500,500].map(x=>({x,y:64,z:0})),{width:9,sidewalk:4,lamps:true})
 const p={...project,objects:[road],zones:[]}
 const spec={area:box(-475,474,-120,120),fill:{...fill,maxFrontages:12,maxEstates:4,homesPerEstate:8}}
 const first=await run(p,spec),second=await run(p,spec)
 ready(first);ready(second)
 assert.equal(first.access.passed,44)
 assert.ok(first.fill.street.links.length<=256)
 assert.ok(first.fill.estimate.writes>500000&&first.issues.some(i=>i.code==='PATCH_REVIEW'))
 assert.ok(first.batches.every(b=>b.ids.length<=32))
 assert.deepEqual(first.fill.estimate,second.fill.estimate)
 const geometry=c=>c.fill.estates.map(r=>({spec:r.spec,targets:r.targets}))
 assert.deepEqual(geometry(first),geometry(second))
 assert.equal(new Set(first.fill.estates.flatMap(r=>r.targets.map(t=>at(t.x,t.z)))).size,8)
})

test('自动填充 · 只接受公开参数，拒绝过期、取消、单批越限和存档关联，无工作区改动',async()=>{
 const {project,ctx,spec,fill,area}=infillSite(),before=save(project)
 const defaults=districtSpec(project,{area,fill:{roadId:fill.roadId,era:'tower'}})
 assert.deepEqual(defaults.fill,{roadId:fill.roadId,era:'tower',maxEstates:2,homesPerEstate:4,maxFrontages:4})
 for(const changes of [{maxEstates:5},{homesPerEstate:1},{maxFrontages:13},{era:'other'},
  {roadId:'keep'},{roadId:'unknown'},{homesPerEstate:2.5},{planting:1},{planting:'false'},{items:[]},{estates:[]},{ready:true}])
  assert.throws(()=>districtSpec(project,{area,fill:{...fill,...changes}}))
 await assert.rejects(run({...project,world:{}},spec),/未关联/)
 const single=await planDistrict(ctx,spec,{singleBatch:true})
 assert.ok(!single.ready&&single.issues.some(i=>i.code==='BUDGET'))
 assert.throws(()=>districtProject(project,single))
 const controller=new AbortController()
 await assert.rejects(planDistrict(ctx,spec,{signal:controller.signal,onProgress(stage){
  if(stage.includes('最终场景'))controller.abort()
 }}),{name:'AbortError'})
 assert.equal(save(project),before)
 const c=await planDistrict(ctx,spec)
 ready(c)
 await assert.rejects(replanDistrict(ctx,c,{seed:42}),/重新试算/)
 const edited={...project,objects:project.objects.map(o=>o.id===fill.roadId?{...o,hidden:true}:o)}
 assert.throws(()=>districtProject(edited,c))
 assert.equal(save(project),before)
})
