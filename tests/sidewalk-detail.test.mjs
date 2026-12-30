import test from 'node:test'
import assert from 'node:assert/strict'
import {bundle} from './bundle.mjs'
import {tools} from '../mcp/tools.cjs'
import {tools as editor} from '../mcp/editor-tools.cjs'

const {makeRoad,makeBuilding,generate,gradedRoad,regrade,sidewalkProfiles,withSidewalkDetail,
 fresh,valid,parseProject,serialize,initialView,compileBoxes,materialResolver,
 auditWalkWidth,inspectDistrict,proposal,describe,fileFeatures,requiresNewFile,reviewStreets}=bundle(`
 export * from './engine/index.ts'
 export {fresh,valid,parseProject,serialize,initialView} from './src/model'
 export {materialResolver} from './src/terrain/properties'
 export {compileBoxes} from './src/structure'
 export {auditWalkWidth} from './src/streets/width'
 export {inspectDistrict} from './src/district-inspect'
 export {proposal,describe} from './src/planner'
 export {fileFeatures,requiresNewFile} from './src/assembly-data'
 export {reviewStreets} from './src/streets/dependencies'
`)
const p=(x,z,y=64)=>({x,y,z})
const start=p(-48,0),middle=p(0,0),end=p(48,0)
const paths=[[start,end],[start,middle,p(0,48)],[p(-48,-48),p(48,48)],[start,middle,p(48,17)]]
const project=(...objects)=>({...fresh(),objects})
const options={width:7,markings:false,lamps:false,sidewalkProfile:'shaded',foundation:2}
const road=(sidewalkDetail='full',points=paths[0])=>makeRoad('rd',points,{...options,sidewalkDetail})
const clip={minX:-30,minY:62,minZ:-14,maxX:-1,maxY:64,maxZ:15}
const snapshot=(roads,area)=>{
 const blocks=new Map()
 generate(roads,(x,y,z,state)=>blocks.set([x,y,z].join(),state),area)
 return blocks
}
test('转角补面 · 10 种预设在直路、直角、45°、缓弯均维持建议净宽，不改变旧路',()=>{
 for(const [id,profile] of Object.entries(sidewalkProfiles))for(const points of paths){
  const old=makeRoad('rd',points,{width:7,lamps:false,sidewalkProfile:id})
  const r=withSidewalkDetail(old,'corners')
  const measured=auditWalkWidth(project(r),r,profile.clear)
  assert.ok(measured.passed,JSON.stringify({id,points,measured}))
  assert.deepEqual(withSidewalkDetail(r,null),old)
  assert.equal(r.sidewalk,old.sidewalk)
 }
 const split=road('full',[start,middle,end])
 assert.deepEqual(snapshot([split]),snapshot([road()]))
})

function connected(cells){
 assert.ok(cells.size>100)
 const q=[cells.values().next().value]
 while(q.length){
  const v=q.pop()
  if(cells.delete(v))q.push(v-1,v+1,v-1000,v+1000)
 }
 assert.equal(cells.size,0)
}
test('导向与排水 · 两侧四连通，盖板齐平，有沟底和空腔，负坐标切片及混合道路一致',()=>{
 const material=materialResolver()
 for(const mode of ['guide','drain','full'])for(const points of paths){
  const r=road(mode,points),map=snapshot([r]),guide=new Set(),channel=new Set()
  const far=gradedRoad('far',[p(200,0),p(260,0)],'L1')
  assert.deepEqual(snapshot([r],clip),snapshot([r,far],clip))
  for(const [key,value] of snapshot([r],clip))assert.equal(map.get(key),value)
  for(const state of new Set(map.values()))assert.ok(material(state).registered,state)
  for(const [key,state] of map){
   const [x,y,z]=key.split(',').map(Number)
   if(state==='minecraft:yellow_concrete')guide.add(1000*x+z)
   if(state==='minecraft:air'&&y===63){
    channel.add(1000*x+z)
    assert.equal(map.get([x,62,z].join()),'minecraft:stone_bricks')
    assert.match(map.get([x,64,z].join()),/^minecraft:(iron_block|polished_deepslate)$/)
   }
  }
  if(mode!=='drain')connected(guide)
  else assert.equal(guide.size,0)
  if(mode!=='guide')connected(channel)
  else assert.equal(channel.size,0)
  assert.ok(auditWalkWidth(project(r),r,2).passed)
 }
 const map=snapshot([road()])
 for(const z of [-4,4]){
  assert.equal(map.get([0,64,z].join()),'minecraft:iron_block')
  assert.equal(map.get([1,64,z].join()),'minecraft:polished_deepslate')
  assert.equal(map.get([1,63,z].join()),'minecraft:air')
 }
})

test('边沟始终限于既有路基，地下保护区、结构和未知世界阻止施工，普通远端修改不受影响',()=>{
 const r=road(),scene=project(r),none=project()
 const box=z=>compileBoxes('base',p(-7,z,63),'地下结构',[[0,0,0,0,0,0,'minecraft:stone']],{cells:0,writes:0,volume:0})
 assert.deepEqual(reviewStreets(none,scene).issues,[])
 assert.deepEqual(reviewStreets(scene,project(r,box(6))).issues,[])
 assert.equal(reviewStreets(scene,project(r,box(90))),undefined)
 for(const next of [project(r,box(4)),project(box(-4),r),
  {...scene,zones:[{minX:-7,maxX:-7,minZ:-4,maxZ:-4,minY:62,maxY:62,id:'keep',name:'保护'}]}]){
  const issue=reviewStreets(none,next).issues[0]
  assert.equal(issue.code,'DRAIN_CONFLICT')
  assert.equal(issue.point.x,-7)
  assert.equal(reviewStreets(scene,next).issues[0].code,'DRAIN_CONFLICT')
 }
 assert.equal(reviewStreets(none,{...scene,world:{}}).issues[0].code,'DRAIN_CONFLICT')
 assert.throws(()=>valid({...r,foundation:1}),/路基/)
 assert.throws(()=>valid({...r,sidewalk:3,sidewalkProfile:'plain'}),/至少 4/)
 assert.throws(()=>road('drain',[start,p(48,0,65)]),/同高/)
 assert.throws(()=>makeRoad('r',paths[0],{sidewalk:3,sidewalkDetail:'drain'}),/路基/)
 assert.throws(()=>gradedRoad('r',paths[0],'L5',{sidewalkDetail:'guide'}),/分级/)
 assert.equal(regrade(r,'L5').sidewalkDetail,undefined)
})

test('构造选项 · 两端 schema、操作、另存和重开一致，edit 可清除后再缩窄断面',()=>{
 for(const list of [tools,editor]){
  const props=list.find(t=>t.inputSchema.properties.operations)?.inputSchema.properties.operations.items.properties
  assert.deepEqual(props.sidewalkDetail.enum,['corners','guide','drain','full'])
  assert.ok(props.set.properties.sidewalkDetail.enum.includes(null))
 }
 const run=(q,op)=>proposal(JSON.stringify({operations:[op]}),q).objects[0]
 const op={type:'road.add',...options,sidewalkDetail:'full',points:[[-48,64,0],[48,64,0]]}
 const r=run(project(),op),scene=project(r)
 assert.equal(describe(r).sidewalkDetail,'full')
 assert.equal(requiresNewFile(scene.format,scene.format,fileFeatures(project(withSidewalkDetail(r,null))),fileFeatures(scene)),true)
 assert.deepEqual(parseProject(serialize(scene,initialView())).objects[0],r)
 const clear=run(scene,{type:'edit',id:r.id,set:{sidewalkDetail:null,sidewalkProfile:'plain',foundation:0}})
 assert.equal(clear.sidewalkDetail,undefined)
 assert.equal(clear.sidewalk,2)
 assert.equal(r.sidewalkDetail,'full')
 for(const bad of ['__proto__',null,1,''])assert.throws(()=>run(project(),{...op,sidewalkDetail:bad}))
})

const inspect=(r,...others)=>inspectDistrict({project:project(r,...others)},
 {mode:'sidewalkWidth',roadId:r.id},new AbortController().signal)
const block=(x,z,y)=>compileBoxes('beam',p(x,z,y),'横梁',[[0,0,0,0,0,0,'minecraft:stone']],{cells:0,writes:0,volume:0})

test('分级道路按独立步行断面和共享路实测，车道及非机动车带不可借用',async()=>{
 for(const [grade,widths] of Object.entries({L2:[2,2],L3:[2,2],L4:[2,2],L5:[1,1],L6:[3],L7:[2]})){
  const r=gradedRoad('rd',paths[0],grade,{lamps:false})
  const a=await inspect(r)
  assert.deepEqual(a.sides.map(v=>v.minimum),widths)
  assert.equal(a.grade,grade)
  assert.ok(a.complete&&a.passed)
  if(widths.length===1)assert.equal(a.sides[0].side,'path')
 }
 const r=gradedRoad('rd',paths[0],'L4',{lamps:false})
 const narrowed=await inspect(r,block(0,-3,66))
 assert.deepEqual(narrowed.sides.map(v=>v.minimum),[1,2])
 assert.equal(narrowed.passed,false)
 assert.deepEqual(narrowed.headroom.first,p(0,-3,66))
 for(const road of [gradedRoad('rd',paths[0],'L1'),gradedRoad('rd',paths[0],'L4',{pedestrians:false})]){
  const a=await inspect(road)
  assert.ok(!a.complete&&!a.passed)
  assert.match(a.sides[0].reason,/禁止步行/)
 }
})

test('坡路高差额外检查抬升一格的头顶扫掠，不能把净空合格当作净宽通过',async()=>{
 for(const points of [[start,p(48,0,65)],[p(48,0,65),start]]){
  const r=makeRoad('r',points,{sidewalk:3})
  const ok=await inspect(r)
  assert.equal(ok.headroom.blocked,0)
  assert.equal(ok.headroom.steps,6)
  assert.ok(!ok.complete&&!ok.passed)
  const blocked=await inspect(r,block(-1,-5,67))
  assert.equal(blocked.headroom.blocked,1)
  assert.deepEqual(blocked.headroom.first,p(-1,-5,67))
  assert.equal((await inspect(r,block(-4,-5,67))).headroom.blocked,0)
 }
})

test('入口斜坡与人行道的交叠精确到入口和列，未写入的末端落脚区不算坡道',async()=>{
 const r=makeRoad('rd',paths[0],options)
 const house=makeBuilding('house',-6,65,-24,{style:'residential',width:13,depth:13,
  entranceDesign:{plinthHeight:1,porch:{approach:'ramp'}}})
 const a=await inspect(r,house)
 assert.deepEqual(a.sides.map(s=>s.minimum),[2,5])
 const [overlap]=a.rampOverlaps
 assert.deepEqual([overlap.buildingId,overlap.entryKey,overlap.columns],['house','main',9])
 assert.match(auditWalkWidth(project(r,house),r,4).sides[0].reason,/入口坡道/)
 const clear=await inspect(r,{...house,z:-27})
 assert.equal(clear.rampOverlaps,undefined)
 assert.equal(clear.minimum,5)
})
