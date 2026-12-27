import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {flatSite,riverSite,complexSite,planningContext} from './fixtures/planning.mjs'

const {planLots,districtSpec,surveySite,planRoads,auditDistrict,districtEntries,makeRoad,makeBuilding,
 planFrontage,fresh,bounds,design,valid,touches,initialView,parseProject,serialize}=bundle(`
 export {planLots} from './src/urban/lots'
 export {districtSpec} from './src/urban/spec'
 export {surveySite} from './src/urban/survey'
 export {planRoads} from './src/urban/roads'
 export {auditDistrict,districtEntries} from './src/district-audit'
 export {planFrontage} from './src/frontage'
 export {makeRoad,makeBuilding} from './engine/index.ts'
 export {fresh,bounds,design,valid,touches,initialView,parseProject,serialize} from './src/model'
`)

const targets={warehouse:0,residential:0,shop:0}
const at=(x,z,y=64)=>({x,y,z})
async function setup(s,overrides={},roads){
 const {project,area,connections,counts,seed}=s,ctx=planningContext(s)
 const spec=districtSpec(project,{area,connections,counts,seed,...overrides})
 const survey=await surveySite(ctx,spec)
 const network=roads?{connected:true,issues:[],joins:[],deadEnds:[],
  roads:roads.map((road,i)=>({road,id:road.id,role:i?'branch':'main',dependsOn:[],grade:0}))}:await planRoads(ctx,spec,survey)
 assert.ok(network.connected,JSON.stringify(network.issues))
 return {ctx,spec,survey,network,run:(change={},options)=>planLots(ctx,{...spec,...change},survey,network,options)}
}

async function verifyEntries(s,network,plan){
 const project={...s.project,objects:[...s.project.objects,...network.roads.map(o=>o.road),...plan.buildings]}
 const raw=serialize(project,initialView()),reopened=parseProject(raw)
 assert.equal(serialize(reopened,reopened.view),raw)
 assert.deepEqual(reopened.objects,project.objects)
 const ids=reopened.objects.filter(o=>o.kind==='building'&&!o.hidden).map(o=>o.id)
 const ctx=planningContext(s,reopened)
 for(let i=0;i<ids.length;i+=8){
  const audit=await auditDistrict(ctx,{ids:ids.slice(i,i+8)})
  for(const b of audit.buildings){
   assert.equal(b.status,'pass',JSON.stringify({b,issues:audit.issues}))
   assert.equal(b.entryWidth,b.openWidth)
  }
 }
}

const expanded=(b,r)=>({...b,minX:b.minX-r,maxX:b.maxX+r,minZ:b.minZ-r,maxZ:b.maxZ+r})
function verifyPlots(s,{spec,survey,network},plan){
 const {area,setback,gap}=spec
 const roads=s.project.objects.filter(o=>o.kind==='road').concat(network.roads.map(o=>o.road))
 const footprint=new Set(),sides=new Set(),blocked=new Set()
 function emit(x,y,z,state){
  if(state!=='minecraft:air')blocked.add([x,y,z].join())
 }
 emit.roadSurface=({kind,roadId,x,y,z})=>{
  footprint.add([x,z].join())
  if(kind==='sidewalk')sides.add([x,y+1,z,roadId].join())
 }
 design(roads,emit,expanded(area,setback))
 assert.equal(new Set(plan.lots.map(l=>l.id)).size,plan.lots.length)
 const parcels=[],buildings=new Map(plan.buildings.map(b=>[b.id,b]))
 assert.equal(buildings.size,plan.buildings.length)
 for(const l of plan.lots){
  const b=l.bounds
  assert.ok(b.minX>=area.minX&&b.maxX<=area.maxX&&b.minZ>=area.minZ&&b.maxZ<=area.maxZ)
  assert.ok(b.minY>=area.minY&&b.maxY<=area.maxY)
  assert.ok(!parcels.some(p=>touches(b,p)),l.id+' overlaps an earlier parcel')
  parcels.push(b)
  if(l.status!=='built')assert.ok(l.reason)
  if(l.status==='excluded'||l.status==='blocked')continue
  const {x,y,z}=l.sidewalk
  assert.ok(sides.has([x,y,z,l.roadId].join()))
  assert.ok(!blocked.has([x,y,z].join())&&!blocked.has([x,y+1,z].join()))
  assert.equal(Math.abs(x-l.entry.x)+Math.abs(z-l.entry.z),setback+1)
  for(let x=b.minX;x<=b.maxX;x++)for(let z=b.minZ;z<=b.maxZ;z++){
   const c=survey.at(x,z)
   assert.ok(!c.blocked&&!c.water&&!c.buffer)
   assert.equal(c.y,l.y)
  }
  for(let x=b.minX-setback;x<=b.maxX+setback;x++)for(let z=b.minZ-setback;z<=b.maxZ+setback;z++)
   assert.ok(!footprint.has([x,z].join()),l.id+' 不满足退距')
  if(l.status!=='built')continue
  const o=buildings.get(l.buildingId)
  assert.ok(o)
  valid(o)
  buildings.delete(l.buildingId)
  const a=bounds(o)
  assert.ok(a.minX>=b.minX&&a.maxX<=b.maxX&&a.minZ>=b.minZ&&a.maxZ<=b.maxZ&&a.minY===b.minY&&a.maxY<=b.maxY)
  assert.equal(o.style,l.use)
  assert.equal(['south','west','north','east'][o.rotation/90],l.front)
  assert.ok(districtEntries(o).some(({door})=>door.x===l.entry.x&&door.z===l.entry.z&&door.y===l.entry.y))
  for(const other of [...buildings.values(),...s.project.objects.filter(o=>o.kind==='building')])
   assert.ok(!touches(expanded(a,gap),bounds(other)),'楼距不足')
 }
 assert.equal(buildings.size,0)
}

for(const make of [flatSite,riverSite,complexSite])test(make.name+' 多路地块和建筑入口',async()=>{
 const s=make(),before=structuredClone(s.project)
 const context=await setup(s),plan=await context.run()
 assert.deepEqual(plan.placed,s.counts)
 assert.deepEqual(plan.shortfall,targets)
 verifyPlots(s,context,plan)
 await verifyEntries(s,context.network,plan)
 assert.deepEqual(s.project,before)
})

test('排除整块地保持原位置，种子可复现，配额变化不改变地块归属',async()=>{
 const s=flatSite(),context=await setup(s),before=structuredClone(s.project)
 const steps=[]
 const first=await context.run({},{onProgress:(...step)=>steps.push(step)})
 assert.ok(steps.findIndex(([s])=>s==='切分地块')<steps.findIndex(([s])=>s==='分配建筑'))
 assert.deepEqual(await context.run(),first)
 const chosen=first.lots.find(l=>l.status==='built')
 const all=await context.run({excludedLotIds:[chosen.id]})
 const empty=all.lots.find(l=>l.id===chosen.id)
 assert.equal(empty.status,'excluded')
 assert.ok(!empty.buildingId&&!empty.use)
 assert.deepEqual(empty.bounds,chosen.bounds)
 assert.ok(all.buildings.every(o=>!touches(bounds(o),chosen.bounds)))
 const difference=await context.run({seed:s.seed+1})
 assert.notDeepEqual(difference.buildings,first.buildings)
 const shapes=p=>p.lots.map(({id,bounds,roadId,front})=>({id,bounds,roadId,front}))
 const vacant=await context.run({counts:targets})
 assert.deepEqual(vacant.buildings,[])
 for(const p of [all,vacant,difference])assert.deepEqual(shapes(p),shapes(first))
 verifyPlots(s,context,all)
 await verifyEntries(s,context.network,all)
 assert.deepEqual(s.project,before)
})

function site(radius,halfDepth,counts=flatSite().counts){
 const area={minX:-radius,maxX:radius,minZ:-halfDepth,maxZ:halfDepth,minY:55,maxY:120}
 return {project:fresh(),area,connections:[at(-radius+8,0),at(radius-8,0)],seed:17,counts}
}

test('缩小选区说明少建数量、位置和不足原因，浅地与过低净空保留为空地',async()=>{
 const s=site(28,22),context=await setup(s,{spacing:0})
 const result=await context.run()
 assert.ok(result.buildings.length>0&&result.buildings.length<12)
 for(const [key,count] of Object.entries(s.counts))assert.equal(result.placed[key]+result.shortfall[key],count)
 assert.ok(result.issues.some(i=>i.level==='warning'&&i.code==='LOT_SHORTFALL'&&/少建/.test(i.message)&&i.point))
 verifyPlots(s,context,result)
 await verifyEntries(s,context.network,result)
 const tight=site(28,15)
 const shallow=await (await setup(tight,{spacing:0})).run()
 assert.deepEqual(shallow.shortfall,tight.counts)
 assert.ok(shallow.lots.some(o=>o.status==='blocked'&&/进深/.test(o.reason)))
 const attic=await (await setup(s,{spacing:0,area:{...s.area,maxY:70}})).run()
 assert.deepEqual(attic.buildings,[])
 assert.ok(attic.issues.some(i=>/净空/.test(i.message)))
 const single=await (await setup(s,{spacing:0,area:{...s.area,maxY:71}})).run()
 assert.ok(single.buildings.length&&single.buildings.every(o=>o.floors===1&&bounds(o).maxY===71))
})

test('遮挡、转角、非对称路缘、隐藏道路、保留投影和自定禁建带全部参与退让',async()=>{
 const s=site(96,80,{warehouse:6,residential:5,shop:3})
 const hidden={...makeRoad('hidden',[at(-44,-80),at(-44,80)]),hidden:true}
 const keep=makeBuilding('keep',19,64,30,{style:'residential',rotation:90})
 const prefab={kind:'prefab',id:'kept-prefab',name:'旧平台',...at(32,-28),rotation:0,mirror:false,includeAir:false,
  template:{name:'平台',width:26,depth:11,height:1,palette:['minecraft:stone'],blocks:[0,0],warnings:[]}}
 s.project.objects.push(hidden,keep,prefab)
 const noBuild=[{...s.area,minX:-25,maxX:-16,minZ:18,maxZ:68}]
 const crossing=[makeRoad('horizontal',s.connections,{width:6,sidewalk:1,lamps:true,lampSpacing:4}),
  makeRoad('vertical',[at(0,-67),at(0,67)],{width:8,sidewalk:3,lamps:true})]
 const context=await setup(s,{setback:4,gap:7,noBuild,keepIds:[keep.id,prefab.id]},crossing)
 const result=await context.run()
 assert.ok(result.buildings.length>=6)
 verifyPlots(s,context,result)
 for(const o of result.buildings){
  const b=bounds(o)
  assert.ok(!touches(b,noBuild[0])&&!touches(b,bounds(prefab)))
  assert.ok(!touches(expanded(b,4),bounds(hidden)))
 }
 await verifyEntries(s,context.network,result)
})

test('道路先按真实标高投影，桥面不生成架空的楼栋和假入口',async()=>{
 const s=site(64,52)
 const above=makeRoad('elevated',s.connections.map(p=>({...p,y:78})))
 const high=await (await setup(s,{},[above])).run()
 assert.deepEqual(high.placed,targets)
 assert.ok(high.issues.some(i=>/不同高/.test(i.message)))
 const hidden={...makeRoad('preserved-road',s.connections),hidden:true}
 s.project.objects.push(hidden)
 const unavailable=await (await setup(s,{},[makeRoad('overlap',s.connections)])).run()
 assert.deepEqual(unavailable.buildings,[])
 assert.deepEqual(unavailable.shortfall,s.counts)
 assert.ok(unavailable.issues.some(i=>i.code==='LOT_NO_FRONTAGE'))
})

test('最大楼距、退距与窄路缘仍留出真实可行的人行通道',async()=>{
 const s=site(136,96,{warehouse:3,residential:2,shop:2})
 const roads=[makeRoad('test-road',s.connections,{width:3,sidewalk:1,lamps:true,lampSpacing:4})]
 const context=await setup(s,{gap:32,setback:14},roads),plan=await context.run()
 assert.deepEqual(plan.placed,s.counts)
 verifyPlots(s,context,plan)
 await verifyEntries(s,context.network,plan)
})

test('入口下方有地下空洞时让出受影响地块，保留其余平整地基',async()=>{
 const s=complexSite(),read=s.readChunks
 s.readChunks=async(coords,detail)=>{
  const chunks=await read(coords,detail)
  if(detail)for(const c of chunks)if(c&&c.cx===-5&&c.cz>=0){
   const section=c.sections.find(s=>s.y===3)
   section.blocks.fill(0,15*256+(c.cz===0?8*16:0))
  }
  return chunks
 }
 const context=await setup(s,{spacing:0})
 assert.match(context.survey.at(-73,23).blocked,/地基/)
 const plan=await context.run()
 assert.ok(plan.buildings.length)
 for(const o of plan.buildings){
  const b=bounds(o)
  assert.ok(b.maxX< -80||b.minX> -65||b.maxZ<8)
 }
 verifyPlots(s,context,plan)
})

test('取消、撤换工程或路网不连通时无部分修改，已有同名编号不重复',async()=>{
 const s=flatSite(),context=await setup(s),before=structuredClone(s.project)
 for(const phase of ['切分地块','分配建筑']){
  const c=new AbortController()
  await assert.rejects(context.run({},{signal:c.signal,onProgress:stage=>{if(stage===phase)c.abort()}}),{name:'AbortError'})
  assert.deepEqual(s.project,before)
 }
 const {ctx,spec,survey,network}=context
 const fail=await planLots(ctx,spec,survey,{...network,connected:false})
 assert.deepEqual(fail.buildings,[])
 assert.deepEqual(fail.shortfall,s.counts)
 const first=await context.run(),id=first.buildings[0].id
 s.project.objects.push(makeBuilding(id,1000,64,1000))
 const revised=await (await setup(s)).run()
 assert.deepEqual(revised.placed,s.counts)
 assert.ok(!revised.buildings.some(o=>o.id===id))
 const replacement=structuredClone(s.project)
 await assert.rejects(context.run({},{onProgress:()=>{ctx.project=replacement}}),/发生变化/)
 assert.deepEqual(s.project,replacement)
})

test('单路手工沿街与自动地块共享临街朝向和退让公式',async()=>{
 for(const vertical of [true,false])for(const reverse of [true,false]){
  const s=site(66,66,{warehouse:2,residential:2,shop:2})
  const points=vertical?[at(0,-53),at(0,53)]:[at(-53,0),at(53,0)]
  const road=makeRoad('manual',reverse?points.reverse():points,{width:6,sidewalk:2})
  const context=await setup(s,{setback:3},[road])
  const {buildings}=await context.run()
  const hand=planFrontage(road,{count:6,side:'both',style:'residential',setback:3},s.project)
  assert.equal(hand.items.length,6)
  assert.equal(buildings.length,6)
  for(const o of [...hand.items,...buildings]){
   const b=bounds(o),positive=vertical?b.minX>0:b.minZ>0
   assert.equal(o.rotation,vertical?(positive?90:270):(positive?180:0))
   const edge=vertical?(positive?b.minX:b.maxX):(positive?b.minZ:b.maxZ)
   assert.equal(edge,positive?9:-8)
  }
 }
})
